# Web de aTempo

El portal del alumno y el panel de administración comparten este paquete. Importan las hojas de `atempo-ui` (`ui/src/styles/tokens.css` y `components.css`) y usan daisyUI y el control de tema compartido de `src/shared/ThemeToggle.tsx`. La web requiere Auth0 y el router; autentica en `/api/auth/login`, `/api/auth/me`, `/api/auth/refresh` y `/api/auth/logout`. Los tokens viven en cookies `HttpOnly`.

## Iniciar la web

Con Node 24 y pnpm 10.33.0, desde la raíz:

```sh
pnpm run atempo
```

El comando instala las dependencias de `web/` y `desktop/` si faltan, arranca en el proyecto Compose `atempo` el router, las tres APIs de persistencia, PostgreSQL, RustFS y Datasette, sirve Vite en `http://localhost:5191` y abre Electron. Vite reenvía `/api/*` al mismo router quitando el prefijo `/api`. Los servicios Docker siguen activos al cerrar Electron. Para usar otro puerto de router, `pnpm run atempo --port 3005`. Para depurar solo la web, `pnpm run atempo --router-only` y en otra terminal `pnpm --dir web dev`.

Auth0 debe estar configurado y disponible para entrar en la web. `profesor@atempo.test` entra en la administración; `ada.lopez@clase.test` corresponde a Ada, alumna. Las contraseñas se gestionan en Auth0 y no se guardan en el navegador.

Si arrancas el router aislado con `pnpm run atempo --router-only --port 3005`, pasa el mismo puerto a la web: `$env:ATEMPO_API_ROUTER_PORT='3005'; pnpm --dir web dev` en PowerShell, o `ATEMPO_API_ROUTER_PORT=3005 pnpm --dir web dev` en macOS/Linux.

## Probar administración

La organización y las personas se guardan en `api-router`, en memoria: el router arranca vacío y las pierde al reiniciarse. Antes de entrar, crea la organización con `profesor@atempo.test` como admin:

```sh
curl -X POST http://localhost:3000/organizations \
  -H 'Authorization: Bearer demo' -H 'Content-Type: application/json' \
  -d '{"name":"Neoland","tax_id":"B87654321","first_name":"Ventura","last_name":"Rodríguez","identification_document":"50123456K","email":"profesor@atempo.test"}'
```

Abre <http://localhost:5191/admin> e inicia sesión como `profesor@atempo.test`. Sin organización, la administración avisa de que tu cuenta todavía no tiene una. El panel incluye **Personas**, **Cursos** y **Mis clases**. En **Personas**, **Invitar persona** guarda una invitación pendiente en la API. **Crear cuenta** pide nombre de la organización, un documento (CIF, NIF, NIE o pasaporte), nombre, apellidos, correo y contraseña. Crea el acceso en Auth0 y la organización en la API, y entra en su administración. La activación de invitaciones está deshabilitada; no se envía correo.

Durante el alta, la web conserva el acceso provisional vigente mientras falta la organización. Si otra pestaña comprueba esa sesión, muestra las rutas públicas y conserva las credenciales del alta. Si la API rechaza un CIF duplicado, corrígelo y vuelve a enviar el formulario con la misma cuenta. Una vez creada la organización, las pestañas pueden comprobar el perfil definitivo.

1. En **Personas**, pulsa **Invitar persona**. Mientras rellenas el formulario la tabla se oculta. Pide los campos de `person`: nombre, apellidos, documento de identidad, correo y, si quieres, fecha de nacimiento y teléfono. Elige **Alumno** o **Profesor** y pulsa **Preparar invitación**. La fila muestra el documento e **Invitación pendiente**. El documento y el correo no se pueden repetir en la organización.
2. Solo hay un admin por organización. Con **Editar** en tu propia cuenta decides con **También soy profesor** si también das clase; no puedes dejarlo mientras tengas cursos.
3. En **Cursos**, pulsa **Crear curso**. Añade nombre, profesor y alumnos, y guarda.
4. Abre el curso y pulsa **Programar sesión**. Selecciona fecha, inicio, fin y aula. El fin debe ser posterior al inicio en el mismo día.
5. Abre la sesión para ver el profesor, el alumnado y la asistencia pendiente.
6. Para probar **Mis clases**, asigna el curso a Ventura Rodríguez. Esa vista muestra sus cursos en modo lectura.

### Sesiones semanales

1. Desde un curso, abre **Programar sesión**. En **Repetición**, elige **Semanal**; **Una sesión** conserva la creación individual. Introduce fecha inicial y final inclusiva, marca días y completa horario y aula compartidos.
2. Comprueba la vista previa y guarda las coincidencias. Las sesiones duplicadas por curso, fecha e intervalo se omiten.
3. Cancela, selecciona un rango sin coincidencias, días vacíos, un rango invertido o más de 366 ocurrencias candidatas: no se escribe ninguna sesión.
4. Edita o elimina una ocurrencia y comprueba que las demás permanecen.

Las fechas del rango son inclusivas y se calculan sin cambios por zona horaria o DST. Cada ocurrencia es una sesión independiente y el límite de 366 se aplica antes de omitir duplicados.

### Editar y eliminar

- **Editar** una persona conserva su identificador y estado. Eliminar un alumno lo retira también de los cursos donde estaba matriculado; para eliminar un profesor asignado, reasigna antes sus cursos.
- Editar un curso permite cambiar nombre, profesor y alumnado. Eliminarlo pide confirmación y elimina sus sesiones programadas; las personas permanecen.
- Editar una sesión permite cambiar fecha, horario y aula. Eliminarla conserva el curso y su alumnado.
- **Cancelar** conserva los datos. **Mis clases** sigue siendo de lectura.

Al recargar el navegador, las personas siguen en `api-router`; los cursos y las sesiones, que aún viven en el navegador, empiezan vacíos. Las cookies `atempo_access` y `atempo_refresh` son `HttpOnly`, `SameSite=Lax`, tienen `Path=/` y no llevan `Max-Age`. El JavaScript no las lee; al recargar, la web llama a `/api/auth/me` y, si hace falta, a `/api/auth/refresh`.

**Cerrar sesión** espera a que termine la renovación en curso antes de revocar el refresh y borrar las cookies. Web Locks coordina la espera entre pestañas cuando el navegador lo admite. Al confirmar un cierre, un inicio de sesión o una fase del alta, la web envía un identificador de revisión opaco a las otras pestañas del mismo origen por `BroadcastChannel` y el evento `storage`, según la disponibilidad del navegador. La pestaña receptora descarta las peticiones y los datos de la sesión anterior y vuelve a comprobar el perfil. Las rutas privadas quedan ocultas hasta resolver la comprobación. Si falla, pulsa **Reintentar**. La web también comprueba la sesión al recuperar el foco o la visibilidad.

## Probar al alumno

Con Vite y el router en marcha, abre <http://localhost:5191/> e inicia sesión con Auth0 como `ada.lopez@clase.test`. El registro abierto y la activación de invitaciones están deshabilitados. Las invitaciones pendientes son datos de demostración y no habilitan una cuenta ni envían correo.

Los avisos de la cuenta de ejemplo se guardan en el navegador. `/?reiniciar` limpia los datos locales y el idioma elegido y abre el inicio del alumno. Usa **Cerrar sesión** para terminar la sesión de Auth0.

### Registrar la asistencia

Con `pnpm run atempo`, abre **Hoy → Abrir lista** en Electron. Como alumna, escanea el QR o escribe las seis cifras en **Registrar asistencia** en la web. El QR y el código cambian cada 30 segundos. [Probar el QR desde un móvil](../README.md#probar-el-qr-desde-un-móvil-en-la-misma-wifi)

La web manda el código al router (`POST /check-ins`), que verifica la sesión, comprueba el código y la matrícula y registra la llegada con la lista abierta. La marca aparece en **Hoy** en unos segundos. Cuando el intento activo registra una llegada (`201`), la web la confirma en cuanto responde el POST. Si la marca ya existía (`200`), el intento activo muestra el aviso. La web vuelve a consultar el historial en ambos casos mientras la sesión siga vigente, incluso si saliste de la pantalla de registro. La confirmación visible actualiza su hora cuando el historial devuelve la marca de la sesión de clase identificada por el POST. Solo el intento vigente puede mostrar la confirmación o el aviso y cambiar de pantalla.

El escaneo continúa tras un error aislado del lector, mientras la cámara espera una imagen o cuando la imagen no contiene un QR. Si el lector falla tres veces seguidas, la web apaga la cámara, abre el formulario y muestra un aviso del fallo de lectura. Escribe las seis cifras que ves en ese momento debajo del QR y pulsa **Registrar**.

Si falla la consulta del historial, **Inicio** conserva en memoria el comprobante con la hora confirmada de esa clase y muestra la asistencia como registrada. **Resumen** indica el fallo y ofrece **Reintentar**, que vuelve a consultar las marcas guardadas. Si vuelves con Atrás y el navegador restaura la página desde memoria, el comprobante queda oculto hasta verificar que sigue siendo la misma sesión.

Si Atrás restaura la misma visita a **Confirmación**, la web conserva en memoria el identificador de la clase y su fecha programada durante la comprobación. Tras verificar la misma sesión, **Confirmación** muestra la hora corregida que devuelve el historial. Si el historial confirma que se retiró la marca, vuelve a **Inicio**. La referencia se descarta al salir de **Confirmación** o cambiar de sesión.

Al recibir un historial válido, **Inicio** retira el comprobante y usa el identificador y la fecha programada de la sesión confirmada para aplicar el resultado. Esa fecha sitúa la marca en el día de la clase aunque la llegada en UTC caiga en otro día. Si la marca se corrigió, muestra su nueva hora. Si se retiró, Inicio refleja la retirada aunque el historial contenga otra llegada del mismo día.

## Probar el historial y las rutas del alumno

Sin sesión, abrir una pantalla privada del alumno devuelve al login Auth0. El enlace de registro de asistencia por QR pide iniciar sesión antes de guardar la entrada.

**Resumen** consulta `GET /api/students/me/attendances` con la cookie de sesión. Antes de mostrar las marcas o el historial vacío, la web comprueba que la petición siga vigente y que el correo verificado en `X-Atempo-Student-Email` coincida con el perfil activo. Si la cabecera falta o carece de un correo válido, descarta las filas y vuelve a comprobar el perfil. Si la respuesta identifica a otro alumno, descarta las filas y oculta las pantallas privadas hasta comprobar la cuenta. Si la comprobación falla o devuelve el perfil anterior, las mantiene ocultas y ofrece **Reintentar**. Las marcas aceptadas se conservan en memoria mientras dure la sesión.

Cada fila corresponde a una clase, aunque haya varias el mismo día. La web y Electron muestran la hora guardada tanto si la fecha y la hora están separadas por `T` como por un espacio. Si falta la hora de entrada, la fila conserva la fecha y el estado con «—» en la hora.

Compara la fecha, la hora y el estado con **Hoy** en el panel del profesor. Tras una corrección, vuelve a abrir **Resumen** para ver el estado guardado. Puedes repetir la consulta desde otro navegador o desde **Resumen de asistencia** en Electron integrado con la misma cuenta. El lector de la demo aislada de Electron usa su historial de ejemplo en memoria.

Ante un `401` al leer el historial, la web intenta restaurar la sesión y repite la consulta una vez si confirma que sigue siendo la misma. Si el reintento vigente también devuelve `401`, borra el estado local de esa sesión y vuelve al acceso.

Con sesión iniciada y el servidor de desarrollo en marcha, abre estas rutas a 390 px en ambos temas:

- `/student/history?fixture=carga` muestra el estado de carga.
- `/student/history?fixture=vacio` muestra el historial vacío y los totales de una cuenta sin clases.
- `/student/history?fixture=error` muestra un error de carga. **Reintentar** vuelve al historial de la cuenta.

Los fixtures solo funcionan en desarrollo. Sin `fixture`, el historial carga las marcas del alumno desde el router.

## Idioma

La web del alumno sale en el idioma del navegador, o en español si el navegador no está en español ni en inglés. Se cambia en **Idioma**, en el menú de la cuenta, y en la cabecera del login; la elección se guarda en `localStorage` como `atempo-student-lang`. Los textos viven en `src/locales/es.json` y `src/locales/en.json`, sin librería de traducción: el español es el original y la reserva. `src/lang/` tiene el mismo módulo que el escritorio: `useText()` para los textos y `format.ts` para fechas, horas y números con `Intl`. La administración (`/admin`) sigue el mismo idioma: tiene el control en su cabecera y en su entrada, y sus textos viven en `src/admin/locales/es.json` y `en.json`.

El portal sigue consultando la asistencia guardada en el router cuando falla el almacenamiento local. Los perfiles de presentación que se hayan leído se conservan en memoria si no puede guardarse su migración. Los avisos de retraso y ausencia siguen guardándose en el navegador. Si la lista de avisos guardada no puede leerse por completo, el formulario muestra el error y conserva lo que ya estaba guardado.

## Comprobar los cambios

Desde `web/`, `pnpm lint` pasa ESLint y `pnpm build` comprueba los tipos y genera `dist/`. Las pruebas de la web viven en `desktop/tests/` y reutilizan Playwright: las focales de administración y `web-student.spec.ts`, que captura las pantallas del alumno a 390 px en los dos temas. Desde la raíz, con las dependencias nativas de `desktop/` instaladas:

```sh
cd desktop
pnpm exec playwright test --config playwright.admin.config.ts --workers=1 --retries=0 --update-snapshots=none
```

La configuración sirve y cierra su propio Vite en el puerto 5193; no necesita que abras el servidor de desarrollo del puerto 5191.
