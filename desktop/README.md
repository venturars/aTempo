# desktop

App de escritorio para profesor, alumno y administración, con Electron, React y TypeScript. Es un prototipo: las demos usan datos en memoria. La pantalla de arranque es el login y cada pantalla tiene su dirección en el hash, por ejemplo `#/student/dashboard` para el dashboard del alumno.

El arranque habitual de web y Electron es `pnpm run atempo` desde la raíz, como explica el [arranque rápido](../README.md#arranque-rápido-con-auth0). Las recetas de esta página arrancan solo Electron para depurar y probar escenarios; no sustituyen a la aplicación completa.

## Arrancar

La forma recomendada de abrir la ventana de Electron es en tu ordenador, con Node 24 y pnpm 10.33.0. Si te falta esa versión de pnpm, instálala con `npm install --global pnpm@10.33.0`. Las dependencias que instalas aquí son aparte de las de Docker.

Desde la raíz de la copia que vas a revisar:

```sh
cd desktop
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm dev
```

Comprueba que las versiones muestran `v24.x` y `10.33.0`.

### Cuentas de ejemplo

Abre la demo aislada desde la raíz con `pnpm run demo:desktop`, sin configurar `ATEMPO_API_ROUTER_URL` para ese proceso. Usa el formulario **Entrar** con una de estas cuentas públicas de ejemplo:

| Perfil | Correo | Contraseña | Destino |
| --- | --- | --- | --- |
| Profesor | `profesor@atempo.test` | `Profesor123!` | Hoy, en el panel del profesor |
| Alumno | `ada.lopez@clase.test` | `clase-2026` | Dashboard de Ada López |
| Administración | `admin@atempo.test` | `admin-demo` | La misma administración que la web: Personas, Cursos y Mis clases |

El correo admite mayúsculas y espacios laterales; la contraseña debe coincidir exactamente. Una contraseña incorrecta o un correo desconocido muestran un error y conservan el login.

Las cuentas, las invitaciones activadas, la sesión, la asistencia y los cambios de ejemplo viven en memoria del renderer. Recargarlo o reiniciar completamente la aplicación vacía la sesión y restablece los datos de ejemplo. Para empezar desde cero, sal con **Cmd+Q** en macOS (cerrar solo la ventana no termina el proceso), detén `pnpm dev` con **Ctrl+C** y vuelve a ejecutarlo desde `desktop/`.

### Escenarios de la API simulada

En la demo aislada, la pestaña Hoy usa un cliente de la API con datos simulados. Para elegir otro escenario, arranca desde la raíz con `pnpm run demo:desktop -- --api-fixture=<nombre>`. Opciones disponibles: `empty` (sin clases hoy), `denied` (sin acceso), `unauthenticated` (sesión caducada y vuelta al login), `network` (las escrituras no llegan), `timeout` (las escrituras no responden en 10 segundos), `server-error` (las escrituras responden 500), `conflict` (la clase se abrió desde otro sitio), `expired-code` (el primer código del QR llega caducado) o `code-unavailable` (las dos primeras peticiones del código fallan).

El comando prepara las dependencias de Electron y actualiza la copia local de `atempo-ui` antes de abrir la aplicación.

### Hoy y Administración contra `api-router`

Para conectar Hoy y Administración con `api-router`, arráncalo desde la raíz con `pnpm run atempo --router-only` y abre la app desde `desktop/`:

```sh
ATEMPO_API_ROUTER_URL=http://localhost:3000 pnpm exec electron-vite dev -- --api-transport=http
```

Usa una cuenta de Auth0 con un perfil activo admitido en el [login](#login-con-auth0). El proceso principal añade el token de acceso a las peticiones. Si falta, el router responde `401` y la app vuelve al login. En **Hoy**, el docente selecciona una fecha civil y una sesión de un curso asignado. El router decide si se puede abrir la lista en ese día y el QR lleva el UUID de esa sesión. La lista muestra al alumnado matriculado y recupera las marcas guardadas en SQLite. En el recorrido conectado, las horas de llegada se muestran y corrigen en la zona de planificación de la sesión. Una hora local inexistente no se acepta; si una hora se repite por el cambio horario, se conserva la segunda ocurrencia cuando ya estaba registrada y, para una nueva selección, se usa la primera. «Simular llegada» y «Volver a abrir» son controles de la demo. Las personas administradoras activas pueden abrir su directorio y planificación en [Administración HTTP](#administración-http). El ejemplo usa macOS/Linux. En PowerShell, asigna la variable con `$env:` antes de ejecutar `pnpm`.

## Login con Auth0

En desarrollo, con `ATEMPO_API_ROUTER_URL=http://localhost:3000` en el entorno del proceso Electron, el login y el registro llaman al router mediante el proceso principal de Electron. La aplicación empaquetada usa la URL incorporada durante la [preparación del paquete](#build) y no la variable del entorno. El Access Token y el Refresh Token se cifran con `safeStorage` y solo permanecen en memoria del proceso principal hasta salir o cerrar la aplicación. El renderer no recibe los tokens. El paquete exige HTTPS; en desarrollo también se admite HTTP en loopback. En Linux se rechaza el backend `basic_text` de `safeStorage`. Sin una URL configurada, el login y el registro mantienen las cuentas de ejemplo para la demo y Playwright; una invitación muestra el servicio como no configurado.

Tras el login, el proceso principal verifica con `GET /auth/me` que el correo autenticado coincide con el correo normalizado del formulario. Al entrar o restaurar una sesión HTTP, Electron abre un perfil de ejemplo para su alias Auth0 solo si el router devuelve `demoAccount: true`. Si falta ese campo, exige una ficha activa y abre el espacio de su rol. Administración requiere `organization_admin`. Si el login habitual no reconoce un perfil admitido, Electron cierra esa sesión y vuelve al login. Una ficha pendiente se activa en el primer acceso si el correo está verificado en Auth0 y coincide con el de la ficha, sin enlace de invitación. Si el login no devuelve ninguna ficha visible, ya sea porque el correo no está verificado o porque no hay ficha para él, el login muestra un aviso para verificar el correo en Auth0, comprobar que es el de la ficha y volver a entrar.

Ante `401`, el proceso principal comparte la renovación en curso (`POST /auth/refresh`) y repite cada petición una vez con el nuevo token. Si el servicio de renovación falla temporalmente, se conservan la sesión y el formulario de administración para reintentar. Si la renovación se rechaza o el nuevo token vuelve a recibir `401`, se cierra esa sesión. «Cerrar sesión» limpia los tokens locales y vuelve al login aunque falle la revocación en el servidor. Si puede leer el refresh token guardado, el proceso principal solicita su revocación con `POST /auth/logout`. Las contraseñas de las cuentas de Auth0 no se guardan en el repositorio. La [web](../web/README.md), en cambio, guarda los tokens en cookies `HttpOnly`.

## Administración HTTP

Con `--api-transport=http`, Personas, Cursos y Mis clases usan el mismo directorio y planificación en PostgreSQL que la web. Hoy usa las operaciones persistentes de asistencia sujetas al rol, la organización y la asignación del docente. Las sesiones y los fichajes de ejemplo de la demo aislada usan memoria transitoria del router, separada de SQLite.

### Acceso y sesión

Cada vez que vuelves a entrar en Administración, la app comprueba la identidad, el rol y la organización antes de mostrar las fichas que ya tenía cargadas. Ante `403`, oculta el directorio, descarta las respuestas anteriores y repite la comprobación. Si la comprobación falla temporalmente, el directorio sigue oculto y puedes reintentar.

Si se confirma la pérdida del rol, también en la primera apertura de Administración, la cuenta con perfil docente vuelve a Hoy sin acceso a Administración y la cuenta exclusivamente administrativa vuelve al login. Si la sesión caduca mientras estás en Hoy, la app borra la sesión y el directorio cargado y vuelve al login.

Cuando termina la sesión, desde cualquier pantalla («Cerrar sesión», caducidad o pérdida de permiso que la cierra), la app descarta los datos cargados de Hoy. El siguiente login, de la misma u otra cuenta docente, los vuelve a leer de la API.

### Cursos y sesiones

Un curso admite varios docentes y Mis clases incluye los cursos en los que la persona es docente principal o adicional. Al editar, el formulario envía la versión leída y los campos modificados. Si se pierde la respuesta de una baja, al reintentar se consulta el estado en la API. Una ausencia confirmada retira el curso y sus sesiones, o solo la sesión si esa era la baja. Si la API confirma que el registro existe, se conserva y se puede volver a solicitar la baja.

Si otra persona cambió el curso o la sesión que estás editando, al guardar aparece un conflicto y el formulario conserva lo escrito. La app vuelve a leer el curso y las personas de la organización, o las sesiones del curso. Cierra el formulario con **Cancelar** y ábrelo de nuevo para ver la versión vigente. Si la lectura falla por un error temporal, se conservan los datos anteriores y el siguiente guardado vuelve a leer.

Si se pierde la respuesta al programar una sesión única, envía otra vez los mismos datos. Si la sesión ya estaba guardada, la app la recupera sin duplicarla. Un envío con otros datos que choca con ese horario da conflicto. La app recuerda los envíos sin confirmar solo en memoria: se olvidan al cerrar la sesión, perder el acceso o recargar.

Si la respuesta de un lote semanal llega después de otro cambio confirmado en el mismo curso, la app vuelve a leer las sesiones del curso en lugar de aplicar las de la respuesta. Así, una sesión borrada mientras tanto no reaparece. El aviso de sesiones creadas cuenta las que creó el lote, incluida esa. Si la lectura falla, se muestra el error; al repetir el envío, las fechas ya guardadas se omiten y el calendario se vuelve a leer.

## Aceptar una invitación en Electron

La aplicación instalada debe estar registrada para el esquema `atempo:` y tener incorporada la URL del router durante la [preparación del paquete](#build). Usa la aplicación empaquetada para probar el enlace del navegador en macOS y Linux. [Enlaces de protocolo en Electron](https://www.electronjs.org/docs/latest/tutorial/launch-app-from-url-in-another-app)

1. Abre el enlace de correo en la web y elige abrir aTempo. El enlace de escritorio tiene la forma `atempo://invite#token=<token>`. Puede abrir la aplicación o traer al frente una instancia que ya esté abierta.
2. Entra con la cuenta Auth0 del destinatario. Si necesitas crear la cuenta, hazlo en el formulario de invitación, verifica el correo en Auth0 y vuelve al enlace para entrar. La ficha y sus permisos se activan al confirmar el canje. [Verificación de correo en Auth0](https://auth0.com/docs/manage-users/user-accounts/verify-emails)
3. Comprueba que se abre **Panel docente** para el profesor o el portal del alumno. En **Hoy**, el profesor activo puede elegir entre las sesiones del día y ver el alumnado del curso seleccionado; las vistas de ejemplo quedan reservadas a la demo. Cierra sesión y vuelve a entrar con la misma cuenta. Puedes reabrir el enlace tras abandonar el intento, mientras siga vigente. Si el enlace ya se usó, vuelve al login. Si caducó, pide otro a tu organización.

Prueba con un enlace de captura local y un doble de Auth0. Usa un buzón de prueba dedicado para comprobar el correo de verificación con Auth0.

## Probar la invitación en la demo aislada

Con las dependencias de `desktop/` instaladas, detén el arranque normal y abre la demo con este comando desde `desktop/`:

```sh
pnpm dev -- --invitation=731905
```

1. En **Hola, Lucía**, escribe una contraseña de al menos 8 caracteres y pulsa **Entrar**. Se activa `lucia.martin@atempo.test` y se abre **Hoy**.
2. Pulsa tu nombre al pie de la barra lateral y selecciona **Cerrar sesión**. Vuelve a entrar con el correo de Lucía y la contraseña que elegiste.
3. Si vuelves a abrir la misma invitación durante ese arranque, aparece el login con un aviso de que la cuenta ya está activada.

El comando simula una invitación de la demo con datos locales. Usa `--invitation=264018` para probar a Bruno Sanz como alumno o `--invitation=000000` para ver el aviso de enlace no válido.

## Cambiar la contraseña del profesor

1. En el panel de profesor, pulsa tu nombre y elige **Cambiar contraseña**.
2. Escribe la contraseña actual y una nueva de al menos 8 caracteres. Repite la nueva y pulsa **Guardar contraseña**.
3. Usa **Cerrar sesión** para comprobar que la contraseña anterior se rechaza y que la nueva abre el panel.

En la demo aislada, las invitaciones activadas y los cambios de contraseña duran hasta que recargas el renderer o reinicias Electron.

## Probar Próxima clase en Electron

1. Arranca `pnpm run atempo` con [Auth0 de prueba](../README.md#arranque-rápido-con-auth0). Usa una cuenta alumna activa con correo verificado y una cuenta administradora de la misma organización de prueba. Entra en la [administración web](http://localhost:5191/admin) con la cuenta administradora.
2. En **Cursos**, prepara tres cursos con un docente activo asignado. Matricula al alumno en dos de ellos.
3. En la ficha de cada curso, usa **Programar sesión**. Programa una sesión pasada y dos futuras entre los cursos con matrícula. En el curso sin matrícula, programa una sesión futura que empiece antes que las otras dos. Usa las fechas y horas civiles de la zona configurada en el router.
4. En Electron, inicia sesión con la cuenta alumna y abre **Próxima clase** desde `#/student/dashboard`. Comprueba que muestra el curso, la fecha y la hora de inicio de la primera sesión futura de sus cursos. Pulsa **Volver** para regresar al dashboard.
5. En administración, reprograma la primera sesión para que empiece después de la segunda. Abre de nuevo **Próxima clase** y comprueba que muestra la segunda. Pulsa **Volver**.
6. Cambia las fechas u horas de las sesiones de los cursos del alumno para que todas hayan empezado. Abre **Próxima clase**, comprueba el estado vacío y pulsa **Volver**.
7. En uno de los cursos con matrícula, reprograma una de sus sesiones para que empiece en el futuro. Abre **Próxima clase**, comprueba que aparece esa sesión y pulsa **Volver**.
8. Retira al alumno de ese curso desde **Editar curso** y deja la misma sesión futura en el calendario. Abre **Próxima clase**, comprueba el estado vacío y pulsa **Volver** para regresar al dashboard.

La demo aislada muestra el estado vacío con su cuenta de ejemplo. Para consultar el calendario persistido, usa el arranque integrado con Auth0 y la cuenta de prueba matriculada.

## Probar el Resumen de la organización

1. Arranca `pnpm run atempo` con la configuración de [Auth0 de prueba](../README.md#arranque-rápido-con-auth0) e inicia sesión con una cuenta administradora activa, la misma que abre [Administración HTTP](#administración-http).
2. Desde la cabecera de Administración, pulsa **Resumen**, o abre `#/organization/dashboard`. La pantalla pide el Resumen al router con la zona horaria del equipo y pinta la organización de la sesión, sin la insignia de prototipo. Las métricas sin base válida (base desconocida, enviada como `null`, o base 0) salen como «sin datos»; solo una base mayor que cero con `count` 0 sale como 0.
3. Con el router parado o con un fallo, la pantalla muestra el error con **Reintentar**. Sin acceso administrativo, o ante un `403`, muestra el aviso de acceso. Un `401` devuelve al login. Pulsa el enlace de la cabecera para volver a Administración.

La demo aislada abre el Resumen con los datos de ejemplo y la insignia de prototipo, sin llamar al router. `pnpm dev -- --organization-dashboard` hace lo mismo sin credenciales de Auth0; con Auth0 configurado abre la misma ruta, pero la pantalla pide el Resumen al router y no pinta el ejemplo.

## Probar los avisos

Los avisos de ejemplo necesitan el router con Auth0, directorio en modo demo y cuentas de ejemplo sin ficha pendiente ni activa. El router admite también avisos persistentes acotados por matrícula y asignación, sin convertir la clase de ejemplo en curso real. Arranca `pnpm run atempo` desde la raíz, que abre Electron con `--api-transport=http`. Un administrador del tenant tiene que marcar como verificados los correos de `profesor@atempo.test` y `ada.lopez@clase.test` en Auth0. El router obtiene el estado del JWT o de `/userinfo`, como explica [Correo verificado](../api-router/README.md#correo-verificado).

1. Entra como `ada.lopez@clase.test` y pulsa **Avisar de retrasos o ausencias** (`#/student/notice`).
2. Elige **Llego tarde** o **No puedo ir**, el día y, en un retraso, la hora de llegada, después de las 09:00 y antes de las 18:00. El motivo es opcional. Pulsa **Enviar**.
3. La confirmación aparece solo cuando el servidor tiene el aviso guardado. Si el envío falla, el formulario conserva lo escrito; reenviar los mismos datos deja un solo aviso. Si la sesión caduca y no se puede renovar, la app vuelve al login y descarta el borrador.
4. Entra como `profesor@atempo.test`. En **Hoy**, **Avisos de la clase** muestra alumno, tipo, clase, fecha, hora prevista en un retraso, motivo y momento de recepción, con los de la fecha de clase más reciente primero. La lista se vuelve a leer al entrar en **Hoy** y al recuperar el foco de la ventana. Si falla, ofrece **Reintentar**.

Con una ficha docente real, **Hoy** muestra los avisos del curso de la sesión seleccionada. Si no hay sesión, no muestra avisos de otro curso. Al cambiar de curso o de cuenta, descarta los avisos anteriores; al volver a **Hoy**, recuperar el foco o pulsar **Reintentar**, consulta el curso actual. La demo conserva los avisos de su curso de ejemplo incluso sin sesión seleccionada.

La demo local de Electron sin router abre el formulario, pero el envío falla. **Avisos de la clase** solo aparece con `--api-transport=http`. La app mantiene los avisos cargados en memoria. Los avisos de ejemplo se guardan en memoria del router, separada de SQLite, se pierden al reiniciarlo y no se comparten entre instancias.

El formulario de Electron aplica los días de lunes a viernes y el horario de 09:00 a 18:00 solo a la cuenta de demo. A una cuenta real le exige la hora de llegada en un retraso; el día y la hora los valida el servidor.

## Probar Estadísticas

Con `--api-transport=http`, **Estadísticas** usa los cursos, alumnos y sesiones que el router devuelve al docente, con la asistencia de las sesiones abiertas y cerradas. Sin router muestra los datos de ejemplo. Prepara un curso asignado al docente, con matrículas y alguna sesión con la lista cerrada, y arranca `pnpm run atempo` desde la raíz.

1. Entra con el docente y abre **Estadísticas**. En **Tabla**, elige el curso y compara las marcas con las de **Hoy**. El porcentaje y los reconocimientos cuentan solo las sesiones cerradas. El filtro de fechas cambia la tabla sin volver a consultar el router.
2. Pulsa el nombre de un alumno. La ficha enseña su porcentaje, tardes, ausencias, historial de sesiones abiertas y cerradas y los avisos que ha enviado en ese curso.
3. Abre **Tendencias** y pide los patrones de la clase o de un alumno. Usa todo el histórico de sesiones cerradas, sin el filtro de fechas, y necesita al menos 4 sesiones con registros (clase) o 4 registros (alumno). El router necesita la [configuración de Groq](../api-router/README.md#tendencias-con-groq).

## Probar el QR, el historial y las correcciones

1. Arranca `pnpm run atempo` desde la raíz. Entra en Electron con un docente activo asignado a un curso de prueba que tenga una sesión programada para hoy. En **Hoy**, selecciona esa sesión y pulsa **Abrir lista**. El QR lleva su UUID y el código de seis cifras cambia cada 30 segundos.
2. En la web, inicia sesión con un alumno activo matriculado en ese curso. Abre el enlace del QR o escribe el código en **Registrar asistencia**. Comprueba la llegada en la lista de **Hoy** que emitió el QR.
3. Abre **Resumen** en la web y compara la fecha de la clase, el estado y el instante de llegada con la marca de **Hoy**. **Hoy** usa la zona de planificación correspondiente al instante de llegada y el historial web usa la zona del navegador. Si difieren, convierte ambas horas a la misma zona. Comprueba la persistencia al recargar y volver a entrar con las mismas cuentas. Para ver la marca en Electron, entra con la cuenta alumna y abre **Resumen de asistencia**. **Registrar asistencia** en Electron lleva al portal web.
4. Como profesor, cambia el estado o la hora con la lista abierta o cerrada. Puedes añadir un motivo y consultar la corrección al pasar el ratón por el estado. Comprueba la marca corregida al volver a abrir **Resumen** en la web o **Resumen de asistencia** en Electron. Si el historial de Electron ya está abierto, se actualiza al recuperar el foco de la ventana.

Para verificar la versión desplegada con cuentas Auth0 de Staging QA, sigue la [aceptación manual](../README.md#aceptación-manual-después-del-despliegue). El portal documenta [el fichaje](../web/README.md#registrar-la-asistencia) y [las comprobaciones de identidad del historial](../web/README.md#probar-el-historial-y-las-rutas-del-alumno).

### Probar el QR desde un móvil en la misma wifi

El QR abre el sitio del alumno, que el arranque integrado sirve en <http://localhost:5191>. Desde un móvil, usa la IP del ordenador en la wifi. El origen configurado debe coincidir con la dirección que abre el móvil. Los ejemplos usan macOS/Linux; en PowerShell, asigna las variables con `$env:` antes de ejecutar `pnpm`.

1. Configura `ATEMPO_WEB_ORIGIN=http://<ip-del-ordenador>:5191` en el `.env` de la raíz y arranca el router desde la raíz con `pnpm run atempo --router-only`.
2. En otra terminal, desde la raíz, ejecuta `pnpm --dir web dev --host 0.0.0.0` para que el móvil alcance Vite.
3. Desde `desktop/`, arranca Electron con el transporte HTTP y el sitio del alumno en esa dirección:

   ```sh
   VITE_STUDENT_SITE_URL="http://<ip-del-ordenador>:5191" ATEMPO_API_ROUTER_URL=http://localhost:3000 pnpm exec electron-vite dev -- --api-transport=http
   ```

### Probar el lector simulado de Electron

En la demo aislada, inicia sesión con la cuenta local de Ada. Pulsa **Registrar asistencia**, **Escanear** y **Llegar a las 08:58**. Debe aparecer el estado **Presente** con la hora **08:58**. Pulsa **Volver** y **Resumen de asistencia** para comprobar la nueva entrada en el historial de ejemplo.

El lector ofrece lecturas simuladas. El historial y la lista del profesor de la demo aislada usan sus propios datos de ejemplo en memoria.

## Comprobaciones

Desde la raíz, en Docker, con las versiones del equipo:

```sh
docker compose run --rm desktop pnpm typecheck
docker compose run --rm desktop pnpm lint
```

`pnpm typecheck` comprueba los tipos. La [CI de una pull request](../docs/CONTRIBUTING.md#qué-comprueba-la-ci) ejecuta además los tests de administración.

### Visual test

`pnpm run test:visual` construye la app de escritorio y la web y ejecuta las pruebas de Playwright, de una en una, con Electron oculto en macOS. Se lanza en tu ordenador, no en Docker, con las dependencias de `desktop/`, `web/` y `docs/storybook/` instaladas en él.

Las pruebas Electron usan `tests/helpers/electron.ts` para ejecutar el main, preload y renderer construidos con las ventanas nativas ocultas. El arnés funciona en macOS y aborta en otras plataformas. Instala guardas antes de cargar el main, comprueba visibilidad y foco nativos y vigila el PID en primer plano desde antes del arranque hasta el cierre. El arranque normal con `pnpm dev` no cambia.

Primero construye Storybook desde `docs/storybook/` con `pnpm build-storybook`. Después, desde `desktop/`:

```sh
pnpm run test:visual --global-timeout=900000 --update-snapshots=none
```

El comando construye sin abrir la app, comprueba la fuente y el build, y pasa el smoke oculto antes de probar SIGKILL y ejecutar el resto de la suite. Playwright usa un solo worker, sin reintentos, y detiene la ejecución ante el primer fallo.

El smoke comprueba la entrada en el DOM, la navegación por hash y una captura no vacía mientras la ventana sigue oculta y sin foco. El helper comprueba la fuente y el build antes de cada lanzamiento y revisa la auditoría nativa al terminar, incluido el cierre. Si falla una guarda o la observación de macOS, el arnés cierra sus procesos y la suite se detiene.

Cada arranque imprime `Hidden Electron evidence: <directorio>`. Ese directorio `atempo-hidden-*`, dentro del checkout, guarda `native.jsonl`, `foreground.jsonl` y `lifecycle.jsonl` para auditar la ventana, el primer plano y el cierre de los procesos. La captura del smoke queda en la carpeta de salida de su test.

El arnés guarda las descargas de prueba en un directorio aislado dentro del checkout, sin abrir el diálogo nativo y conservando el evento `download` de Playwright. Cuando confirma la salida de Electron y del watchdog sin error y pasan las comprobaciones de propiedad y ruta, elimina las descargas y el perfil `user-data` de ese arranque y conserva las auditorías. Si el proceso padre termina antes de limpiar o falla alguna de esas condiciones, pueden quedar el perfil y las descargas.

La suite del sistema visual sirve `docs/storybook/storybook-static` en `http://127.0.0.1:6006` y lo cierra al terminar, aunque falle. El puerto 6006 tiene que estar libre: si tienes Storybook en Docker, páralo antes con `docker compose stop storybook`.

## Build

Antes de construir una distribución, establece `apiRouterUrl` en `desktop/src/main/routerConfig.json` con la URL HTTPS del router de confianza de ese entorno. La configuración se incorpora al proceso principal durante la compilación; no pongas credenciales, parámetros de consulta ni fragmentos en la URL. El valor inicial está vacío: un paquete construido así muestra la invitación como servicio no configurado y no envía el token. Cambiar el fichero después de construir no modifica el paquete: vuelve a compilarlo y distribuirlo.

Para una distribución conectada al router, configura también `VITE_STUDENT_SITE_URL` en el entorno de compilación con el origen HTTPS del portal web del alumno, por ejemplo `export VITE_STUDENT_SITE_URL=https://alumnos.example.org`. En PowerShell usa `$env:VITE_STUDENT_SITE_URL = "https://alumnos.example.org"`. Usa el origen real del entorno, sin ruta, credenciales, consulta ni fragmento. Los comandos de empaquetado detienen la compilación si falta, no es HTTPS o apunta a localhost. El valor queda incorporado al paquete: cambiar la variable después de construir no cambia el enlace. Una distribución de demo sin router configurado no exige esta variable; el desarrollo conserva su valor local por defecto.

Para verificar la distribución, instala el paquete, cierra completamente aTempo y abre un enlace de invitación de prueba desde el navegador, sin depender de `ATEMPO_API_ROUTER_URL` ni `VITE_STUDENT_SITE_URL` en la sesión del sistema. Comprueba que aparece el formulario de invitación y que el canje llega al router previsto por HTTPS. Desde una ficha de alumno activa, pulsa **Registrar asistencia** y **Abrir en la web** y verifica que se abre el formulario en el origen HTTPS configurado, no en localhost. Repite la invitación con la aplicación ya abierta. Las pruebas automatizadas no sustituyen esta comprobación del enlace instalado ni de HTTPS de extremo a extremo.

```bash
# For windows
$ pnpm run build:win

# For macOS
$ pnpm run build:mac

# For Linux
$ pnpm run build:linux
```

## Ventana de Electron desde Docker (experimental)

`desktop-gui` prepara la copia de `atempo-ui` en el volumen de dependencias antes de construir la app dentro de Docker y abrir su ventana a través del servidor X11 de tu ordenador. Es más lenta que `pnpm dev` en el ordenador: no usa la GPU y no recarga al editar. Solo está probada en macOS.

En macOS, una sola vez:

1. Instala XQuartz: `brew install --cask xquartz`, desde una terminal donde puedas escribir tu contraseña.
2. Abre XQuartz. En Ajustes → Seguridad, activa «Permitir conexiones de clientes de red». Cierra XQuartz y ábrelo otra vez.

Cada vez que abras XQuartz, deja entrar a Docker y arranca la app desde la raíz:

```sh
/opt/X11/bin/xhost +localhost
docker compose up desktop-gui
```

Para pararla, `Ctrl+C`. Al terminar, `/opt/X11/bin/xhost -localhost` vuelve a cerrar la pantalla.

En Linux o Windows con WSL2, cambia la pantalla con `ATEMPO_DISPLAY`. Por ejemplo, `ATEMPO_DISPLAY=:0 docker compose up desktop-gui`, además de montar el socket de X11 de tu sistema. Está sin probar.
