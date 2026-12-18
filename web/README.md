# Web de aTempo

El portal del alumno, el panel de administración y la entrada al panel instalado del profesor comparten este paquete. Importan las hojas de `atempo-ui` (`ui/src/styles/tokens.css` y `components.css`) y usan daisyUI y el control de tema compartido de `src/shared/ThemeToggle.tsx`. La web requiere Auth0 y el router; autentica en `/api/auth/login`, `/api/auth/me`, `/api/auth/refresh` y `/api/auth/logout`. Los tokens viven en cookies `HttpOnly`.

## Iniciar la web

Con Node 24 y pnpm 10.33.0, desde la raíz:

```sh
pnpm run atempo
```

El comando instala las dependencias de `web/` y `desktop/` si faltan, arranca en el proyecto Compose `atempo` el router, las tres APIs de persistencia, PostgreSQL, RustFS y Datasette, sirve Vite en `http://localhost:5191` y abre Electron. Vite reenvía `/api/*` al mismo router quitando el prefijo `/api`. Los servicios Docker siguen activos al cerrar Electron. Para usar otro puerto de router, `pnpm run atempo --port 3005`.

Para entrar en la web conectada, usa una cuenta de Auth0 con correo verificado y un perfil activo admitido en el directorio. Las contraseñas se gestionan en Auth0. La vista de ejemplo se abre desde la [demo de desarrollo](#probar-al-alumno).

### Solo la web

El comando `pnpm run atempo` ya sirve la web. Usa este arranque aislado solo para depurar la web sin Electron o para exponer Vite en la red local. Requiere el `.env` de Auth0 en la raíz, Docker y Node 24 con pnpm 10.33.0. Desde la raíz, arranca el router sin abrir Electron:

```sh
pnpm run atempo --router-only
```

En otra terminal:

```sh
cd web
pnpm install --frozen-lockfile
pnpm dev
```

Abre <http://localhost:5191/> para el alumno o <http://localhost:5191/admin> para administración.

Si arrancas el router aislado con `pnpm run atempo --router-only --port 3005`, pasa el mismo puerto a la web: `$env:ATEMPO_API_ROUTER_PORT='3005'; pnpm --dir web dev` en PowerShell, o `ATEMPO_API_ROUTER_PORT=3005 pnpm --dir web dev` en macOS/Linux.

## Probar administración

Abre <http://localhost:5191/admin>. **Crear cuenta** pide el nombre de la organización, el nombre y apellidos de su administrador, el documento (CIF, NIF, NIE o pasaporte), el correo y la contraseña. Crea el acceso en Auth0 y guarda la organización y su administrador por la API. Si tu cuenta ya tiene organización, entra con sus credenciales.

El alta requiere que el correo de Auth0 esté verificado. Si la cuenta se crea con el correo aún sin verificar, sigue el enlace de verificación de Auth0 y vuelve a enviar el formulario con el mismo correo y contraseña. Si recargas la página, vuelve a rellenar los datos: la contraseña no se guarda entre visitas. También puedes reanudar el alta con una cuenta Auth0 existente sin organización usando sus credenciales. La organización no se crea hasta que el router confirma la titularidad del correo.

Los avisos de alta están disponibles en español e inglés. Ante un rechazo genérico, el formulario pide revisar los datos y volver a intentarlo. Si la solicitud contiene datos no válidos, señala los campos que identifica o pide revisar el formulario. Si la contraseña incumple la política, indica cómo corregirla. Ante un problema temporal de conexión o de servicio, pide volver a intentarlo más tarde. Si el proveedor confirma que existe una cuenta, la web intenta recuperar el alta con sus credenciales. Si esa identidad ya tiene ficha, el aviso dirige a iniciar sesión.

Si se interrumpe el envío, vuelve a enviar el mismo formulario con el mismo correo. Cada pestaña conserva su propio intento hasta que completas o restableces el formulario. Si envías el formulario con otro correo, empiezas otro intento. Si Auth0 confirmó la creación y el router guardó esa confirmación, cualquier instancia puede retomar el alta durante 30 minutos aunque se haya perdido la respuesta inicial. Si se perdió el resultado antes de guardar la confirmación, el intento queda incierto y no se recupera automáticamente. Si no se puede reservar ese intento, el formulario conserva los datos y muestra un aviso neutro en el idioma seleccionado: pide ayuda a la persona o al equipo que facilitó el acceso por el canal habitual. El aviso no confirma si existe una cuenta y el router no repite la creación mientras el intento siga protegido.

El panel incluye **Personas**, **Cursos** y **Mis clases**. En **Personas**, **Invitar persona** guarda una ficha pendiente en la API. Después del [canje](#aceptar-una-invitación), vuelve a abrir **Personas** o recarga la página para ver la misma ficha como activa. Al crear o editar un curso de esa organización, puede seleccionarse según su rol. Si desaparece un curso mientras se consultan sus sesiones, el panel vuelve a consultar la lista una vez y muestra los cursos con sus sesiones confirmadas.

Durante el alta, la web conserva el acceso provisional vigente mientras falta la organización. Si otra pestaña cambia o comprueba la sesión, el formulario abierto conserva sus datos durante la verificación; las pantallas privadas siguen protegidas. Si la API confirma un CIF duplicado en el primer envío, corrígelo y vuelve a enviar el formulario con el mismo correo. La contraseña ya está definida para la cuenta y no se puede cambiar desde esa corrección. Si cambias el correo normalizado después de un conflicto definitivo, el formulario borra la contraseña y la prueba anteriores y pide una contraseña para el nuevo intento; los cambios equivalentes de mayúsculas o espacios conservan la recuperación.

Si se pierde la respuesta de creación de la organización o falla temporalmente el servicio, el resultado puede ser incierto. El formulario conserva y bloquea los datos de la organización; vuelve a pulsar el botón de alta para reenviar los mismos datos con la misma clave de intento. El router comprueba la cuenta y los datos antes de reconocer una creación anterior. Si el reintento de creación falla, incluso por un conflicto, el aviso indica que el resultado sigue sin resolverse y ofrece reintentar con los mismos datos o pedir ayuda. Los datos de la organización siguen bloqueados porque la petición anterior podría completarse todavía. Si cambia la sesión mientras se espera la respuesta, la web permite volver a enviar y descarta tanto el éxito como los errores de la sesión anterior, conservando el intento incierto. Una vez creada la organización, las pestañas pueden comprobar el perfil definitivo.

Antes de publicar esta versión de la web, despliega el router compatible con la recuperación sin prueba y la idempotencia por identidad en **todas** las instancias. `GET /auth/signup-capabilities` comprueba la capacidad de prueba de recuperación, pero no distingue estas capacidades nuevas ni garantiza que el POST posterior llegue a la misma instancia. Mantén todas las instancias compatibles mientras la web nueva esté activa, también durante una reversión del router.

Si la sesión provisional caduca o cambia antes de completar la organización, vuelve a enviar el formulario con la contraseña actual de la cuenta. El router autentica la identidad y comprueba el correo verificado antes de recuperar la sesión. La prueba permanece en la memoria de la pestaña; si se pierde o caduca, puedes reanudar el alta con las credenciales de la misma cuenta. Una prueba presente debe tener firma válida y corresponder al intento. Si la identidad ya tiene ficha, el formulario dirige al acceso ordinario. Ante otros rechazos con resultado incierto, conserva el intento y ofrece pedir ayuda. El contrato está descrito en el [router](../api-router/README.md#auth0).

1. En **Personas**, pulsa **Invitar persona**. Mientras rellenas el formulario la tabla se oculta. Pide los campos de `person`: nombre, apellidos, documento de identidad, correo y, si quieres, fecha de nacimiento y teléfono. Elige **Alumno** o **Profesor** y pulsa **Preparar invitación**. La fila muestra el documento e **Invitación pendiente**. El documento y el correo no se pueden repetir en la organización.
2. Solo hay un admin por organización. Con **Editar** en tu propia cuenta decides con **También soy profesor** si también das clase; no puedes dejarlo mientras tengas cursos.
3. En **Cursos**, pulsa **Crear curso**. Añade el nombre, uno o varios docentes y el alumnado, y guarda.
4. Abre el curso y pulsa **Programar sesión**. Selecciona fecha, inicio, fin y aula. El fin debe ser posterior al inicio en el mismo día.
5. Abre la sesión para ver los docentes, el alumnado y la asistencia pendiente.
6. Para probar **Mis clases** con la cuenta demo de Ventura Rodríguez, asígnale el curso como docente principal o adicional. Esa vista muestra sus cursos en modo lectura.

### Sesiones semanales

1. Desde un curso, abre **Programar sesión**. En **Repetición**, elige **Semanal**; **Una sesión** conserva la creación individual. Introduce fecha inicial y final inclusiva, marca días y completa horario y aula compartidos.
2. Comprueba la vista previa y guarda las coincidencias. Las sesiones duplicadas por curso, fecha e intervalo se omiten.
3. Cancela, selecciona un rango sin coincidencias, días vacíos, un rango invertido o más de 366 ocurrencias candidatas: no se escribe ninguna sesión.
4. Edita o elimina una ocurrencia y comprueba que las demás permanecen.

Las fechas del rango son inclusivas y se calculan sin cambios por zona horaria o DST. Cada ocurrencia es una sesión independiente y el límite de 366 se aplica antes de omitir duplicados.

### Editar y eliminar

- **Editar** una persona conserva su identificador y estado. Eliminar un alumno también lo retira de los cursos donde estaba matriculado. Para eliminar a un profesor asignado, reasigna antes sus cursos. Si un cliente de la API quiere retirar el rol de alumno, antes debe quitar sus matrículas. [Contrato de administración](../api-router/README.md#administración-http)
- Editar un curso permite cambiar nombre, docentes y alumnado. Al guardar se envían solo los campos editados. Las matrículas existentes que ya no cumplen los requisitos se muestran como **Matrícula no elegible**, con el nombre de la persona en la organización o su identificador. Desmárcalas para retirarlas y guarda los cambios con las demás matrículas elegibles seleccionadas. El selector solo permite añadir alumnos elegibles. Si otra persona cambió las asignaciones mientras tú solo editabas el nombre, la web vuelve a leer la ficha y reintenta una vez si el nombre sigue siendo el original. Si el formulario muestra un conflicto, conserva los campos y la web vuelve a leer el curso y las personas de la organización. Cierra el formulario con **Cancelar**, ábrelo de nuevo para ver la versión vigente y vuelve a aplicar tus cambios. Si la lectura falla por un error temporal, se conservan los datos anteriores y el siguiente guardado vuelve a leer. Eliminar el curso pide confirmación y elimina sus sesiones programadas. Si alguna tiene una lista de asistencia guardada, se rechaza la eliminación. Si solo existe una reserva de apertura, SQLite puede cancelarla tras comprobar que no hay lista y permitir la eliminación. Las personas permanecen.
- Editar una sesión permite cambiar fecha, horario y aula. Si la sesión cambió desde que abriste la ficha, la API devuelve 409 `SCHEDULED_SESSION_VERSION_CONFLICT` y el formulario conserva los campos introducidos. La web vuelve a leer las sesiones del curso. Cierra el formulario con **Cancelar**, ábrelo de nuevo para ver la versión vigente y vuelve a aplicar tus cambios. Si la lectura falla por un error temporal, se conservan los datos anteriores y el siguiente guardado vuelve a leer. Eliminarla conserva el curso y su alumnado. No se puede editar ni eliminar una sesión que ya tiene una lista guardada, incluso si es anterior a esta regla. Si solo existe una reserva de apertura, SQLite puede cancelarla tras comprobar que no hay lista y permitir el cambio. Si el servicio de asistencia no está disponible para comprobar la sesión, vuelve a intentarlo cuando se restablezca.
- **Cancelar** conserva los datos. **Mis clases** sigue siendo de lectura.

El calendario aplica una edición confirmada solo si la sesión sigue en el curso y la versión recibida es más reciente que la que se muestra. Si la baja se confirma antes de que llegue la respuesta de edición, la sesión sigue ausente. Si se pierde la respuesta al eliminar un curso o una sesión, al reintentar se consulta su estado en la API. La vista retira el curso o la sesión cuando la API confirma su ausencia.

La administración actualiza las listas al recibir la confirmación de la API. El formulario bloquea los campos mientras envía un alta de curso y mientras su resultado siga pendiente. Pulsa **Guardar** de nuevo para enviar la misma propuesta con la misma clave o **Cancelar** para salir. Si el reintento recibe un rechazo confirmado de validación, los campos conservan sus valores y vuelven a estar disponibles. Al guardar la propuesta corregida se usa una clave nueva. Recarga el navegador y reinicia `api-router` con el mismo volumen PostgreSQL. Al volver al curso, comprueba que figuran los docentes, el alumnado y las sesiones.

Las cookies `atempo_access` y `atempo_refresh` son `HttpOnly`, `SameSite=Lax`, tienen `Path=/` y no llevan `Max-Age`. En HTTPS llevan `Secure`. La restauración habitual consulta `/api/auth/me` y, si hace falta, llama a `/api/auth/refresh`. **Cerrar sesión** revoca el refresh y borra las cookies. Para sustituir una sesión al iniciar sesión, Auth0 debe entregar un refresh token no vacío; si no lo hace, el acceso falla y se conservan las cookies de la sesión anterior.

Las operaciones de acceso, registro, cierre y renovación que modifican las cookies se ejecutan de una en una por origen. La web usa Web Locks cuando está disponible y una transacción de IndexedDB sobre un almacén vacío cuando falta, como en HTTP en LAN. Si vence el plazo o la exclusión no está disponible, la operación falla de forma recuperable y puede volver a intentarse. Al entrar, crear una cuenta o salir, las demás pestañas abiertas del mismo origen reciben una señal opaca, invalidan la sesión, el panel y las respuestas pendientes de la cuenta anterior y consultan la identidad de la cookie. Una pestaña con sesión activa también comprueba la identidad al volver al foco y conserva la vista si sigue siendo la misma cuenta.

Si una comprobación necesaria para abrir las rutas privadas falla, esas rutas quedan ocultas y ofrecen **Reintentar**. Un fallo temporal al volver al foco conserva la vista administrativa ya verificada.

## Aceptar una invitación

Las invitaciones quedan diferidas a una versión posterior y no son necesarias para el primer acceso: si el correo de Auth0 está verificado y coincide con el de una ficha pendiente de profesor o alumno, el router la activa al iniciar sesión. Los pasos siguientes siguen disponibles para quien use el enlace.

1. Abre el enlace de aTempo con la forma `<ATEMPO_WEB_ORIGIN>/#invite=<token>`. El navegador pasa el fragmento a la pantalla de invitación, que lo retira de la barra de direcciones. También puedes abrir la invitación en [aTempo instalado](../desktop/README.md#aceptar-una-invitación-en-electron).
2. Si ya tienes una cuenta Auth0 con el correo de la invitación, entra con ella. Si necesitas crearla, elige el alta en la pantalla de invitación, verifica el correo en Auth0 y vuelve a abrir el enlace para entrar. El alta desde el enlace deja la ficha pendiente hasta aceptar. [Verificación de correo en Auth0](https://auth0.com/docs/manage-users/user-accounts/verify-emails)
3. Tras confirmar el canje, el alumno entra en su portal y el profesor puede abrir el panel de aTempo instalado. Ambos pueden volver a entrar con su cuenta. Si abandonas antes de aceptar, vuelve a abrir el enlace vigente. Si ya lo usaste, entra desde el login. Si caducó, pide otro a tu organización.

Si ya tenías una sesión abierta y entras con otra cuenta para aceptar, la sesión anterior se conserva cuando se rechazan las credenciales o la invitación. La nueva sesión se instala después de verificar el correo y aceptar la invitación.

Para probar el flujo completo, usa el doble de Auth0 y un enlace de prueba o captura local. Para probar la verificación con un tenant de Auth0, usa un buzón de prueba dedicado. En Administración, comprueba el estado antes y después y la selección de la persona en un curso de la organización.

## Probar al alumno

Con Vite y el router en marcha, abre <http://localhost:5191/> e inicia sesión con una cuenta alumna activa de Auth0, con correo verificado. El nombre del portal sale de la identidad verificada. **Inicio** consulta el calendario de los cursos matriculados y muestra la próxima clase. Las listas abiertas disponibles para el alumno dan contexto al fichaje. En una cuenta con varias clases el mismo día, cada marca corresponde a su propia sesión.

Para abrir la vista de ejemplo del alumno, usa <http://localhost:5191/?demo=true> con Vite en desarrollo. Esa entrada habilita los datos de demostración durante la navegación del documento. El recorrido conectado muestra el estado vacío o permite reintentar si falla la lectura.

La cuenta de demostración `ada.lopez@clase.test` solo puede usar la clase de ejemplo con correo verificado, directorio en modo demo y sin ficha pendiente ni activa.

`/?reiniciar` limpia los datos locales y el idioma elegido y abre el inicio del alumno. Los avisos de ejemplo están en memoria del router: sobreviven a la recarga del navegador, pero se pierden al reiniciar el router y no se comparten entre instancias. Usa **Cerrar sesión** para terminar la sesión de Auth0.

### Avisar de un retraso o una ausencia

En la demo aislada, con el alumno de ejemplo autorizado, en **Avisar** elige **Llego tarde** o **No puedo ir**, el día y, en un retraso, la hora de llegada. El motivo es opcional y admite hasta 500 caracteres. Se avisa de hoy o de un día posterior, de lunes a viernes, y la hora va después de las 09:00 y antes de las 18:00 (`+01:00`), el mismo horario que aplica el servidor.

Con una ficha real, elige el tipo y la fecha y, para un retraso, la hora de llegada. El servidor comprueba que exista una única sesión programada para ese alumno en la fecha indicada, también si es fin de semana; la web no usa el horario de ejemplo para validarla. La web envía el aviso al router (`POST /api/students/me/notices`) con el correo verificado de la sesión. Confirma y vuelve a **Inicio** solo cuando el servidor responde que lo tiene guardado. Si el envío falla, conserva lo escrito; reenviar los mismos datos deja un solo aviso. Si la cuenta cambió en otra pestaña, el servidor rechaza el envío.

**Resumen** lee los avisos propios del servidor. En la demo, **Inicio** también muestra el último aviso recibido para hoy. Los avisos de ejemplo se conservan mientras siga en marcha la misma instancia del router; los avisos reales se consultan para los cursos en los que la persona está matriculada. Si la lectura falla, se muestra el error con **Reintentar**. La web guarda los avisos en memoria, los descarta al cerrar o cambiar de sesión y, al abrirse, borra los que hubiera en el `localStorage` del navegador sin enviarlos ni mostrarlos.

La cuenta `ada.lopez@clase.test` tiene que estar marcada como verificada en Auth0. El router obtiene ese estado del JWT o de `/userinfo`, como explica [Correo verificado](../api-router/README.md#correo-verificado). El dominio `.test` no recibe correo, así que la marca la pone un administrador del tenant. El profesor lee los avisos en [Electron](../desktop/README.md#probar-los-avisos).

### Registrar la asistencia

Con `pnpm run atempo`, entra como docente asignado, elige en **Hoy** la sesión programada y pulsa **Abrir lista**. En la web, con la cuenta alumna matriculada, escanea el QR o escribe las seis cifras en **Registrar asistencia**. El QR lleva el UUID de esa sesión y el código cambia cada 30 segundos. [Probar el QR desde un móvil](../desktop/README.md#probar-el-qr-desde-un-móvil-en-la-misma-wifi).

La web manda el código y, cuando viene del QR, el UUID al router (`POST /check-ins`). El router comprueba la identidad, el rol activo, la matrícula y la lista abierta. Si se introduce el código a mano, exige un destino inequívoco. La marca aparece en **Hoy** en la sesión que emitió el QR. La web confirma una llegada nueva (`201`) y avisa si ya estaba registrada (`200`). Mientras la sesión de acceso siga vigente, la web vuelve a consultar el historial y actualiza la confirmación visible con la marca de la sesión indicada por el router. Solo el intento vigente puede cambiar la pantalla.

En la demo aislada se usan las cuentas de ejemplo autorizadas y los datos de demostración separados del recorrido conectado.

El escaneo continúa tras un error aislado del lector, mientras la cámara espera una imagen o cuando la imagen no contiene un QR. Si el lector falla tres veces seguidas, la web apaga la cámara, abre el formulario y muestra un aviso del fallo de lectura. Escribe las seis cifras que ves en ese momento debajo del QR y pulsa **Registrar**.

Al fichar, la web envía el correo esperado y el identificador del intento. Si se pierde la respuesta, puede consultar el recibo por intento y, si figura en el QR, por UUID de sesión, también después de cerrar el lector o volver a autenticarse. La recuperación en segundo plano actualiza el historial de la cuenta verificada sin cambiar la pantalla. El recibo conserva la hora y el estado originales incluso con la lista cerrada o el QR caducado; el historial usa las marcas vigentes. Si falta el recibo al reintentar, la web conserva la referencia y pide escanear el QR actual o introducir el código actual. Esa acción crea un intento nuevo sin reenviar automáticamente el código anterior; la referencia anterior se mantiene para consultas posteriores. Al cambiar de cuenta conserva por separado los intentos pendientes y solo recupera los de la cuenta verificada. Las referencias se guardan en el almacenamiento de sesión de la pestaña; si no está disponible, solo sobreviven en memoria y se pierden al recargar o cerrar la pestaña.

Si falla la consulta del historial, **Resumen** indica el fallo y ofrece **Reintentar**, que vuelve a consultar las marcas guardadas. En la demo, **Inicio** conserva en memoria el comprobante con la hora confirmada de la clase de ejemplo y muestra la asistencia como registrada. Si vuelves con Atrás y el navegador restaura la página desde memoria, el comprobante queda oculto hasta verificar que sigue siendo la misma sesión.

Si Atrás restaura la misma visita a **Confirmación**, la web conserva en memoria el identificador de la clase y su fecha programada durante la comprobación. Si el historial falla temporalmente tras verificar la misma sesión, la web mantiene esa pantalla y ofrece **Reintentar**, incluso si una lectura anterior ya sustituyó el comprobante. Con un historial válido, **Confirmación** muestra la hora vigente de esa clase. Si el historial confirma que se retiró la marca, vuelve a **Inicio**. La referencia se descarta al salir de **Confirmación** o cambiar de sesión.

En la demo, al recibir un historial válido, **Inicio** retira el comprobante y usa el identificador y la fecha programada de la sesión confirmada para aplicar el resultado. Esa fecha sitúa la marca en el día de la clase aunque la llegada en UTC caiga en otro día. Si la marca se corrigió, muestra su nueva hora. Si se retiró, Inicio refleja la retirada aunque el historial contenga otra llegada del mismo día.

## Probar el historial y las rutas del alumno

Al abrir el enlace QR, incluso en una pestaña nueva, la web comprueba la sesión del alumno con `POST /api/auth/check-in-session`. Si Atrás restaura la página de fichaje desde la memoria del navegador, la web oculta la página mientras verifica la sesión. El router conectado comprueba el rol activo en el directorio. Si falla esa comprobación, el portal muestra un aviso de fichaje. Cuando falta la sesión, las pantallas privadas piden iniciar sesión en Auth0. El portal conserva el código y el UUID del QR pendiente para reanudarlo con la misma cuenta. En la demo aislada, el acceso a la sesión de ejemplo exige correo verificado, directorio en modo demo y ausencia de ficha pendiente o activa; sus datos permanecen separados de los persistentes.

**Resumen** consulta `GET /api/students/me/attendances` con la cookie de sesión. Antes de mostrar las marcas o el historial vacío, la web comprueba que la petición siga vigente y que el correo verificado en `X-Atempo-Student-Email` coincida con el perfil activo. Si la cabecera falta o carece de un correo válido, descarta las filas y vuelve a comprobar el perfil. Si la respuesta identifica a otro alumno, descarta las filas y oculta las pantallas privadas hasta comprobar la cuenta. Si la comprobación falla o devuelve el perfil anterior, las mantiene ocultas y ofrece **Reintentar**. Las marcas aceptadas se conservan en memoria mientras dure la sesión.

Cada fila corresponde a una clase, aunque haya varias el mismo día. La web y Electron muestran la hora guardada tanto si la fecha y la hora están separadas por `T` como por un espacio. Si falta la hora de entrada, la fila conserva la fecha y el estado con «—» en la hora.

Compara la fecha de la clase, el estado y el instante de llegada con **Hoy** en el panel del docente. El historial web usa la zona del navegador y **Hoy** usa la zona de planificación correspondiente al instante de llegada. Si difieren, convierte ambas horas a la misma zona. Tras una corrección, vuelve a abrir **Resumen** para ver el estado guardado. Puedes repetir la consulta desde otro navegador o desde **Resumen de asistencia** en Electron integrado con la misma cuenta. Para comprobar la versión desplegada con cuentas Auth0, sigue la [aceptación manual en Staging QA](../README.md#aceptación-manual-después-del-despliegue).

Ante un `401` al leer el historial, la web intenta restaurar la sesión y repite la consulta una vez si confirma que sigue siendo la misma. Si el reintento vigente también devuelve `401`, borra el estado local de esa sesión y vuelve al acceso.

Con sesión iniciada y el servidor de desarrollo en marcha, abre estas rutas a 390 px en ambos temas:

- `/student/history?fixture=carga` muestra el estado de carga.
- `/student/history?fixture=vacio` muestra el historial vacío y los totales de una cuenta sin clases.
- `/student/history?fixture=error` muestra un error de carga. **Reintentar** vuelve al historial de la cuenta.

Los fixtures solo funcionan en desarrollo. Sin `fixture`, el historial carga las marcas del alumno desde el router.

## Producción

En producción no hay proxy de Vite. Un Worker de Cloudflare bajo `*.workers.dev` sirve el estático de `dist/` y reenvía `/api` al api-router de la VM. Su código y su configuración están en `deploy/` (`worker.ts` y `wrangler.toml`). La web y la API comparten sitio, así que las cookies llegan en todas las peticiones.

La base de la API sale de `VITE_API_BASE_URL`. Sin esa variable vale `/api`, que es lo que usan el proxy de Vite y el Worker. El origen de la VM es el secreto del Worker `ATEMPO_API_ORIGIN`, no un `--var` ni un valor del repositorio: `wrangler.toml` no lleva ese valor. Sin él, el Worker responde `502 API_PROXY_UNAVAILABLE` en `/api`. La variable `API_ORIGIN` queda como nombre anterior y solo se lee si falta el secreto.

Desde `web/`, `pnpm install` deja `wrangler` y `@cloudflare/workers-types` en `devDependencies`. `pnpm build` genera `dist/` y comprueba `deploy/worker.ts`. El secreto se fija una vez, pegando la URL HTTPS de la VM:

```sh
pnpm exec wrangler secret put --config deploy/wrangler.toml ATEMPO_API_ORIGIN
```

Y después este comando publica el Worker, sin `--var`:

```sh
pnpm exec wrangler deploy --config deploy/wrangler.toml
```

`keep_vars = true` en `wrangler.toml` conserva las variables que ya tenga el Worker en Cloudflare. El despliegue completo, con la VM y las claves, está en [la raíz](../README.md#despliegue-de-producción).

## Idioma

La web del alumno sale en el idioma del navegador, o en español si el navegador no está en español ni en inglés. Se cambia en **Idioma**, en el menú de la cuenta, y en la cabecera del login; la elección se guarda en `localStorage` como `atempo-student-lang`. Los textos viven en `src/locales/es.json` y `src/locales/en.json`, sin librería de traducción: el español es el original y la reserva. `src/lang/` tiene el mismo módulo que el escritorio: `useText()` para los textos y `format.ts` para fechas, horas y números con `Intl`. La administración (`/admin`) sigue el mismo idioma: tiene el control en su cabecera y en su entrada, y sus textos viven en `src/admin/locales/es.json` y `en.json`.

El portal sigue consultando la asistencia guardada en el router cuando falla el almacenamiento local. Los perfiles de presentación que se hayan leído se conservan en memoria si no puede guardarse su migración.

## Comprobar los cambios

Desde `web/`, `pnpm lint` pasa ESLint y `pnpm build` comprueba los tipos y genera `dist/`. Las pruebas de la web viven en `desktop/tests/` y usan Playwright. Incluyen las pruebas de administración y `web-student.spec.ts`, que captura las pantallas del alumno a 390 px en los dos temas. Para ejecutar la suite desde la raíz, necesitas las dependencias de `desktop/` y `web/`, Chromium de Playwright y Docker Compose.

```sh
cd desktop
pnpm exec playwright test --config playwright.admin.config.ts --workers=1 --retries=0 --update-snapshots=none
```

Playwright abre Vite en el puerto 5193 y lo cierra al terminar. Las pruebas de fichaje usan Docker Compose para instalar las dependencias de la SDK y del router con las versiones fijadas en sus ficheros de bloqueo. Arrancan el router y lo detienen al terminar. En un checkout limpio puedes ejecutarlas sin crear un fichero `.env` ni configurar PostgreSQL.
