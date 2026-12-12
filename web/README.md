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

Abre <http://localhost:5191/admin>. **Crear cuenta** pide el nombre de la organización, el nombre y apellidos de su administrador, el documento (CIF, NIF, NIE o pasaporte), el correo y la contraseña. Crea el acceso en Auth0 y guarda la organización y su administrador por la API. Si tu cuenta ya tiene organización, entra con sus credenciales. Para crear una organización de prueba con una cuenta Auth0 existente, sigue el [alta manual en el router](../api-router/README.md#dar-de-alta-una-organización-con-una-cuenta-existente).

El panel incluye **Personas**, **Cursos** y **Mis clases**. En **Personas**, **Invitar persona** guarda una invitación pendiente en la API. La activación de invitaciones está deshabilitada. Si desaparece un curso mientras se consultan sus sesiones, el panel vuelve a consultar la lista una vez y muestra los cursos con sus sesiones confirmadas.

1. En **Personas**, pulsa **Invitar persona**. Mientras rellenas el formulario la tabla se oculta. Pide los campos de `person`: nombre, apellidos, documento de identidad, correo y, si quieres, fecha de nacimiento y teléfono. Elige **Alumno** o **Profesor** y pulsa **Preparar invitación**. La fila muestra el documento e **Invitación pendiente**. El documento y el correo no se pueden repetir en la organización.
2. Solo hay un admin por organización. Con **Editar** en tu propia cuenta decides con **También soy profesor** si también das clase; no puedes dejarlo mientras tengas cursos.
3. En **Cursos**, pulsa **Crear curso**. Añade nombre, profesor y alumnos, y guarda.
4. Abre el curso y pulsa **Programar sesión**. Selecciona fecha, inicio, fin y aula. El fin debe ser posterior al inicio en el mismo día.
5. Abre la sesión para ver el profesor, el alumnado y la asistencia pendiente.
6. Para probar **Mis clases** con la cuenta demo de Ventura Rodríguez, asígnale el curso. Esa vista muestra sus cursos en modo lectura.

### Sesiones semanales

1. Desde un curso, abre **Programar sesión**. En **Repetición**, elige **Semanal**; **Una sesión** conserva la creación individual. Introduce fecha inicial y final inclusiva, marca días y completa horario y aula compartidos.
2. Comprueba la vista previa y guarda las coincidencias. Las sesiones duplicadas por curso, fecha e intervalo se omiten.
3. Cancela, selecciona un rango sin coincidencias, días vacíos, un rango invertido o más de 366 ocurrencias candidatas: no se escribe ninguna sesión.
4. Edita o elimina una ocurrencia y comprueba que las demás permanecen.

Las fechas del rango son inclusivas y se calculan sin cambios por zona horaria o DST. Cada ocurrencia es una sesión independiente y el límite de 366 se aplica antes de omitir duplicados.

### Editar y eliminar

- **Editar** una persona conserva su identificador y estado. Eliminar un alumno también lo retira de los cursos donde estaba matriculado. Para eliminar a un profesor asignado, reasigna antes sus cursos. Si un cliente de la API quiere retirar el rol de alumno, antes debe quitar sus matrículas. [Contrato de administración](../api-router/README.md#administración-http)
- Editar un curso permite cambiar nombre, profesor y alumnado. Las matrículas existentes que ya no cumplen los requisitos se muestran como **Matrícula no elegible**, con el nombre de la persona en la organización o su identificador. Desmárcalas para retirarlas y guarda los cambios con las demás matrículas elegibles seleccionadas. El selector solo permite añadir alumnos elegibles. Si la API devuelve un conflicto 409, el formulario conserva los campos. Recarga la ficha para obtener la versión vigente y vuelve a aplicar tus cambios. Eliminar el curso pide confirmación y elimina sus sesiones programadas. Las personas permanecen.
- Editar una sesión permite cambiar fecha, horario y aula. Si la sesión cambió desde que abriste la ficha, la API devuelve 409 `SCHEDULED_SESSION_VERSION_CONFLICT` y el formulario conserva los campos introducidos. Consulta la versión vigente de la ficha antes de volver a aplicar tus cambios. Eliminarla conserva el curso y su alumnado.
- **Cancelar** conserva los datos. **Mis clases** sigue siendo de lectura.

El calendario aplica una edición confirmada solo si la sesión sigue en el curso y la versión recibida es más reciente que la que se muestra. Si la baja se confirma antes de que llegue la respuesta de edición, la sesión sigue ausente. Solo un alta añade una sesión al calendario.

La administración actualiza las listas al recibir la confirmación de la API. El formulario bloquea los campos mientras envía un alta de curso y mientras su resultado siga pendiente. Pulsa **Guardar** de nuevo para enviar la misma propuesta con la misma clave o **Cancelar** para salir. Si el reintento recibe un rechazo confirmado de validación, los campos conservan sus valores y vuelven a estar disponibles. Al guardar la propuesta corregida se usa una clave nueva. Recarga el navegador y reinicia `api-router` con el mismo volumen PostgreSQL. Al volver al curso, comprueba que figuran el profesor, el alumnado y las sesiones.

Las cookies `atempo_access` y `atempo_refresh` son `HttpOnly`, `SameSite=Lax`, tienen `Path=/` y no llevan `Max-Age`. En HTTPS llevan `Secure`. La restauración habitual consulta `/api/auth/me` y, si hace falta, llama a `/api/auth/refresh`. **Cerrar sesión** revoca el refresh y borra las cookies.

Las operaciones de acceso, registro, cierre y renovación que modifican las cookies se ejecutan de una en una por origen. La web usa Web Locks cuando está disponible y una transacción de IndexedDB sobre un almacén vacío cuando falta, como en HTTP en LAN. Si vence el plazo o la exclusión no está disponible, la operación falla de forma recuperable y puede volver a intentarse. Al entrar, crear una cuenta o salir, las demás pestañas abiertas del mismo origen reciben una señal opaca, invalidan la sesión, el panel y las respuestas pendientes de la cuenta anterior y consultan la identidad de la cookie. Una pestaña con sesión activa también comprueba la identidad al volver al foco y conserva la vista si sigue siendo la misma cuenta.

## Probar al alumno

Con Vite y el router en marcha, abre <http://localhost:5191/> e inicia sesión con Auth0 como `ada.lopez@clase.test`. El registro abierto y la activación de invitaciones están deshabilitados. Las invitaciones pendientes son datos de demostración y no habilitan una cuenta ni envían correo.

El historial y los avisos de alumno de la demo permanecen en el almacenamiento local del navegador. `/?reiniciar` limpia esos datos locales, también el idioma elegido, y abre el inicio del alumno; para cerrar también la sesión Auth0, usa **Cerrar sesión**.

## Idioma

La web del alumno sale en el idioma del navegador, o en español si el navegador no está en español ni en inglés. Se cambia en **Idioma**, en el menú de la cuenta, y en la cabecera del login; la elección se guarda en `localStorage` como `atempo-student-lang`. Los textos viven en `src/locales/es.json` y `src/locales/en.json`, sin librería de traducción: el español es el original y la reserva. `src/lang/` tiene el mismo módulo que el escritorio: `useText()` para los textos y `format.ts` para fechas, horas y números con `Intl`. La administración (`/admin`) sigue el mismo idioma: tiene el control en su cabecera y en su entrada, y sus textos viven en `src/admin/locales/es.json` y `en.json`.

## Registrar asistencia

Abre **Hoy → Abrir lista** en Electron. Desde la web del alumno, escanea el QR o escribe las seis cifras que aparecen debajo. El QR y las cifras cambian cada 30 segundos. Para probar con un móvil, sigue los [pasos de configuración](../README.md#probar-el-qr-y-las-correcciones).

El escaneo continúa tras un error aislado del lector, mientras la cámara espera una imagen o cuando la imagen no contiene un QR. Si el lector falla tres veces seguidas, la web apaga la cámara, abre el formulario y muestra un aviso del fallo de lectura. Escribe las seis cifras que ves en ese momento debajo del QR y pulsa **Registrar**.

La web manda el código, el correo verificado y el identificador del intento a `POST /check-ins`. El router coteja el correo con el de la cookie, comprueba el código, la lista abierta y la matrícula, y registra la llegada como presente o tarde. Con `pnpm run atempo`, la pestaña Hoy de Electron usa ese mismo router y la llegada aparece en la lista del profesor en unos segundos. En la demo, el alumno de la clase con cuenta en Auth0 es `ada.lopez@clase.test`.

Si se pierde la respuesta y el mismo alumno vuelve a autenticarse, la web consulta primero el recibo del intento, incluso si el QR sigue vigente. Si encuentra el recibo, el historial muestra una sola entrada con la hora y el estado de la llegada original. Si el profesor corrigió después la asistencia, su lista conserva la corrección.

Solo cuando el router confirma que falta el recibo, la web vuelve a enviar el código y el identificador originales. Si el primer envío nunca llegó y el QR ya caducó, el alumno ve el aviso de caducidad y ambas listas conservan sus datos. La web descarta las respuestas de la sesión de acceso anterior, incluso si llegan después de recuperar la confirmación.

## Probar el historial y las rutas del alumno

Al abrir el enlace QR, incluso en una pestaña nueva, la web comprueba la sesión del alumno con `POST /api/auth/check-in-session`. Una cookie de alumno vigente permite fichar aunque falle la consulta al directorio, siempre que respondan el health de PostgreSQL y el servicio de asistencia en SQLite. Si falla el servicio, el portal muestra un aviso de fichaje. Cuando falta la sesión, las pantallas privadas del alumno piden iniciar sesión en Auth0. Si hay un fichaje pendiente, el portal conserva el código del QR.

Con sesión iniciada y el servidor de desarrollo en marcha, abre estas rutas a 390 px en ambos temas:

- `/student/history?fixture=carga` muestra el estado de carga.
- `/student/history?fixture=vacio` muestra el historial vacío y los totales de una cuenta sin clases.
- `/student/history?fixture=error` muestra un error de carga. **Reintentar** vuelve al historial de la cuenta.

Los fixtures solo funcionan en desarrollo y no cambian las clases ni los avisos guardados. El historial sin parámetros muestra los datos de la cuenta.

Si falla la lectura del historial local, la pantalla muestra un error de carga y permite volver a intentarlo. Si se pueden leer los datos pero falla el guardado de su migración, la pantalla muestra un aviso y conserva las filas y los totales recuperados.

## Comprobar los cambios

Desde `web/`, `pnpm lint` pasa ESLint y `pnpm build` comprueba los tipos y genera `dist/`. Las pruebas de la web viven en `desktop/tests/` y usan Playwright. Incluyen las pruebas de administración y `web-student.spec.ts`, que captura las pantallas del alumno a 390 px en los dos temas. Para ejecutar la suite desde la raíz, necesitas las dependencias de `desktop/` y `web/`, Chromium de Playwright y Docker Compose.

```sh
cd desktop
pnpm exec playwright test --config playwright.admin.config.ts --workers=1 --retries=0 --update-snapshots=none
```

Playwright abre Vite en el puerto 5193 y lo cierra al terminar. Las pruebas de fichaje usan Docker Compose para instalar las dependencias de la SDK y del router con las versiones fijadas en sus ficheros de bloqueo. Arrancan el router y lo detienen al terminar. En un checkout limpio puedes ejecutarlas sin crear un fichero `.env` ni configurar PostgreSQL.
