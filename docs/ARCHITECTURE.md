# Arquitectura de aTempo

## API, SDK y persistencia

Los frontends son Electron en `desktop/` y el portal web en `web/`. Los dos llaman al router NestJS de [`api-router/`](#api-router): la web mediante el proxy de desarrollo Vite `/api` y Electron desde el proceso principal.

El router traduce HTTP y delega las reglas de negocio en la [SDK de dominio](#sdk-de-dominio). La SDK llega a los datos por las APIs de persistencia, y cada API abre su almacén con un paquete de [`data-access/`](#data-access-y-errors).

| Recorrido | Camino | Almacén o servicio |
| --- | --- | --- |
| Directorio de administración | web o Electron → [`api-router`](#api-router) → [SDK](#sdk-de-dominio) → [`api-postgresql`](#api-postgresql) → [`data-access/postgres`](#data-accesspostgres) | PostgreSQL |
| Próxima clase del alumno | Electron o web → `api-router` → SDK → `api-postgresql` → `data-access/postgres` | PostgreSQL |
| Sesiones del panel, fichaje, historial del alumno y avisos conectados | Electron o web → `api-router` → SDK → `api-sqlite` → `data-access/sqlite` | SQLite del servicio |
| Sesiones del panel, fichaje, historial del alumno y avisos de demo | Electron o web → `api-router` → SDK de demo | Memoria aislada por instancia del router |
| Resumen de la organización | Electron con `--api-transport=http` y Auth0 → `api-router` → SDK → `api-postgresql` (directorio) y API operativa de [`api-sqlite`](#api-sqlite) (sesiones y fichajes) | PostgreSQL y SQLite del servicio |
| API operativa de sesiones y fichajes | servidor autorizado, como `api-router` a través de la SDK → `api-sqlite` → `data-access/sqlite` | SQLite del servicio |
| Justificantes, previsto | servidor autorizado → [`api-rustfs`](#api-rustfs) → [`data-access/rustfs`](#data-accessrustfs) | RustFS |
| [Identidad](#identidad) | frontend → `api-router` | Auth0 |
| [Tendencias de asistencia](#tendencias-de-asistencia) | Electron → `api-router` → SDK | Groq |

Compose publica las APIs solo en `127.0.0.1`: `api-router` en el puerto **3000**, `api-postgresql` en el **3001**, `api-sqlite` en el **3002** y `api-rustfs` en el **3003**. Cada API sirve su documentación OpenAPI y Swagger UI en **`/docs`**.

```mermaid
flowchart LR
  electron[FrontendElectron]
  web[FrontendWeb]
  router[APIRouterNest]
  sdk[sdk_atempoSdk]
  apiPg[apiPostgresql]
  postgresDataAccess[data_access_postgres]
  postgres[(PostgreSQL)]
  sqliteApi[api_sqlite_Flask]
  sqliteDataAccess[data_access_sqlite]
  serviceSqlite[(SQLite_del_servicio)]
  authorizedServer[Servidor autorizado]
  objectApi[api_rustfs_Express]
  rustfsDataAccess[data_access_rustfs]
  rustfs[(RustFS)]
  electron -->|login y API| router
  web -->|login, administración y fichaje| router
  router --> sdk
  sdk -->|directorio de administración y planificación| apiPg
  sdk -->|sesiones del panel, asistencias, avisos y Resumen| sqliteApi
  sqliteApi --> sqliteDataAccess
  sqliteDataAccess --> serviceSqlite
  apiPg --> postgresDataAccess
  postgresDataAccess --> postgres
  authorizedServer -.->|justificantes con Bearer| objectApi
  objectApi --> rustfsDataAccess
  rustfsDataAccess --> rustfs
```

Las flechas discontinuas son flujos previstos. La integración de los justificantes con el flujo de avisos queda pendiente. Los frontends usarán una SDK frontend distinta que llama al router público. La SDK de dominio, `api-postgresql` y `api-sqlite` quedan detrás del router.

## api-router

Carpeta: `api-router/`. Servicio NestJS que comparten Electron y la web. Las rutas, los cuerpos y los códigos de respuesta están en su [README](../api-router/README.md).

`organization/`, `person/`, `course/`, `trends/` y `attendance/` traducen las solicitudes HTTP y llaman a casos de uso de la SDK. `mock-api/` solo aporta el roster de ejemplo cuando `API_MOCK=true` fuera de producción. En la [administración HTTP](../api-router/README.md#administración-http), el router verifica la identidad de Auth0, el rol administrativo activo en la organización y la pertenencia administrativa al resolver el acceso. El alta inicial acepta la identidad autenticada para el mismo correo. Las rutas de cursos admiten `?view=planning` y la programación de sesiones anidada por curso.

`course/` sirve `GET /students/me/next-scheduled-session` a Electron y la web. El router exige que la identidad resuelta acredite la titularidad del correo con `email_verified: true`; obtiene el correo y su estado del JWT o de `/userinfo`. La SDK comprueba el rol activo de alumno y filtra por organización y matrícula en la misma revisión del directorio. La consulta entrega la próxima sesión programada y las listas abiertas accesibles, identificadas por su UUID. [Consulta de próxima clase](../api-router/README.md#próxima-clase-del-alumno).

`AtempoSdkModule` crea la SDK con el adaptador HTTP del directorio (`API_POSTGRESQL_URL` y `ATEMPO_ADMIN_STATE_TOKEN`) y la configuración de Groq. La SDK localiza `api-sqlite` con `API_SQLITE_URL` y llama a su API operativa y a sus rutas de avisos con `ATEMPO_SQLITE_SERVICE_TOKEN`. En Compose, `api-router` depende de `api-sqlite` y recibe esas variables.

### Identidad

En `api-router/src/auth/`, `AuthService` orquesta los casos de uso de Auth0 a través del puerto `IdentityProvider`. Las piezas `auth0-*` implementan el cliente HTTP, la configuración, la verificación del token y la caché de claves de firma. `WebSessionService` arma la sesión web sobre `AuthService`. El controller elige el flujo de web o Electron, escribe las cookies y responde.

- El login y el alta intercambian credenciales con Auth0 mediante Resource Owner Password Grant (`offline_access`). El secreto de cliente solo vive en el router.
- `GET /auth/me` valida el Bearer mediante JWKS, emisor, audiencia y caducidad, o la cookie de acceso de la web. Las claves del JWKS se guardan 5 minutos, y un `kid` desconocido provoca una sola petición más.
- El router toma juntos el correo y su estado de verificación del JWT firmado cuando el par está completo, o del perfil `/userinfo` cuando el sujeto y los datos comunes concuerdan. [Correo verificado](../api-router/README.md#correo-verificado).
- En la web, con origen `ATEMPO_WEB_ORIGIN` (obligatorio; en producción debe ser `https://`), los tokens van en cookies HttpOnly y el JSON no los devuelve. Las funciones de cookie viven en `api-router/src/shared/`.
- Con el directorio persistente, el router resuelve la ficha mediante [`activateVerifiedPerson`](#sdk-de-dominio), que activa la ficha pendiente del correo verificado; con la demo usa `afterAuth`. Solo consulta la ficha cuando la identidad tiene el correo verificado. Al renovar la sesión web, vuelve a resolver el perfil de esa identidad verificada.

El contrato de cada ruta `/auth`, las cookies y las respuestas de error están en [Sesión y autenticación](../api-router/README.md#sesión-y-autenticación) y [Auth0](../api-router/README.md#auth0).

### Panel y fichaje

Las rutas de asistencia y avisos viven en `api-router/src/attendance/`. En asistencia conectada, el router verifica la identidad y la SDK autoriza cada operación según la organización, el rol activo y la asignación del docente o la matrícula del alumno. `AttendanceService` delega en la SDK, inyectada con `ATEMPO_SDK`, y traduce sus errores con `mapAttendanceError`.

El UUID de la sesión programada en PostgreSQL vincula el día y la lista del panel con el estado, los fichajes y los recibos guardados en SQLite. El QR lleva ese identificador. El servidor interpreta la fecha y las horas civiles con su zona IANA configurada y usa su reloj para decidir la apertura, la vigencia del código y la llegada.

Con `API_MOCK=true` fuera de producción, `MockApiModule` habilita los datos de ejemplo y `class-template.ts` aporta la clase de demostración. Las rutas y reglas están en [Asistencia](../api-router/README.md#rutas-de-asistencia-contrato-api-v1) y [Avisos de retraso y ausencia](../api-router/README.md#avisos-de-retraso-y-ausencia).

En la demo aislada, la SDK usa repositorios de sesiones y avisos separados en memoria. `DemoAttendanceGuard` solo permite cuentas de ejemplo autorizadas cuando el directorio es explícitamente no persistente y no existe una ficha para ese correo. Los datos de demo no se comparten entre instancias y se pierden al reiniciar el router.

Hoy y Administración llaman al router desde el proceso principal solo con `--api-transport=http`; sin ese flag usan los clientes locales descritos en [Renderer](#renderer).

## SDK de dominio

Carpeta: `sdk/`. Nombre del paquete: `atempo-sdk`. Sus capas son shared (`Result`, `AppError`), dominio, aplicación, infraestructura y composición; las rutas están en el [mapa de capas](#mapa-de-capas). `api-router` la instala con `file:../sdk`. Sus funciones y casos de uso se describen en [sdk/README.md](../sdk/README.md).

**Acceso.** `afterAuth({ email })` normaliza el correo, comprueba el health de PostgreSQL con `fetch` inyectable y devuelve la ficha activa del directorio persistente. Si la ficha está pendiente o el correo carece de ficha, devuelve `person: null` y no escribe. `activateVerifiedPerson({ email })` hace la misma comprobación y, si la ficha del correo está pendiente con un solo rol de profesor o alumno, la guarda como activa y la devuelve; es la única operación de acceso que escribe, y el router solo la llama con un correo verificado por el servidor.

**Perfil web.** `sdk/src/domain/web-profile.ts` define los perfiles de demo, los perfiles `admin`, `student` y `teacher` de las fichas activas y el perfil provisional `admin` del alta de una organización. `WebSessionService` normaliza con `normalizeEmail` el correo del login y del alta web antes de llamar a Auth0, y el login responde `401 INVALID_CREDENTIALS` cuando la SDK no da perfil. El navegador consulta el perfil definitivo al crearse la persona administradora con `POST /organizations`. Con Electron, el router pasa a Auth0 el correo sin normalizar. `Auth0TokenVerifier` normaliza con la SDK el correo de la identidad de Auth0.

**Directorio.** La SDK lee el directorio en una revisión coherente y envía los cambios por registro. Si la revisión está obsoleta, vuelve a leer y ejecuta de nuevo el comando. El contrato con la API de persistencia está en [Directorio de administración](../api-postgresql/README.md#directorio-de-administración).

**Sesiones del panel.** La SDK aplica las reglas de sesión y asistencia. El router inyecta repositorios en memoria aislados para la demo; los adaptadores de [`api-sqlite`](#api-sqlite) siguen disponibles para otros usos autorizados.

**Resumen de la organización.** `getOrganizationDashboard` es de solo lectura: toma la organización, las personas y los cursos del directorio, y las sesiones con sus fichajes de la API operativa de [`api-sqlite`](#api-sqlite), y calcula el [Resumen](../api-router/README.md#resumen-de-la-organización) en el dominio. El Resumen de escritorio lee `GET /organization/dashboard` en el flujo conectado. La demo aislada usa datos de ejemplo.

## Tendencias de asistencia

`POST /trends` (módulo `trends/`, con `BearerGuard`) recibe `{ scope: 'class' | 'student', records: [{ student, date, status }] }` con alias en `student` y responde 200 `{ period: { from, to }, patterns: [{ title, explanation }] }`. El router llama a `detectAttendanceTrends` de la SDK.

- Un cuerpo inválido da 400. Las fechas se validan con `parseDateOnly` de la SDK: además del patrón `YYYY-MM-DD`, comprueba que el día exista en el calendario, y una fecha inexistente como `2026-02-30` o `2026-13-45` da 400.
- `detectAttendanceTrends` valida la entrada, pide los patrones al puerto `TrendsDetector` y calcula el periodo con las fechas enviadas.
- Su adaptador, `createGroqTrendsClient` (`sdk/src/infrastructure/groq-trends-client.ts`), llama a la API de chat completions de Groq con `fetch` inyectable, temperatura 0, respuesta JSON y un tiempo máximo de 60 s, y valida el JSON recibido.
- Si la IA falla, no está configurada o devuelve algo que no es una lista de patrones, `AI_UNAVAILABLE` se traduce a 502.
- `api-router/src/config/groq.config.ts` es el único sitio que lee `GROQ_API_KEY` (vacía cuenta como ausente) y `GROQ_MODEL` (vacío usa el modelo por defecto definido ahí) y se los pasa a `createSdk`; la clave no llega al renderer ni al repositorio.

La parte de pantalla está en [Renderer](#renderer).

## api-postgresql

Carpeta: `api-postgresql/`. Servicio NestJS. Delega todas sus rutas en [`data-access/postgres`](#data-accesspostgres) y no escribe SQL. Las rutas y sus códigos de respuesta están en su [README](../api-postgresql/README.md).

Cada módulo declara un contrato como clase abstracta (`PersonRepository`, `CourseRepository`, `DatabaseCheck`…), `src/postgres/<módulo>/` lo implementa con el paquete y el módulo Nest los conecta. `DomainErrorFilter` traduce a HTTP los errores del paquete y `PostgresConnection` cierra sus conexiones al cerrar la aplicación. `GET /health` confirma la conexión. Sin `DATABASE_URL`, las rutas de datos y `/health` responden 503.

El directorio de administración se guarda en sus propias tablas, aparte de las seis del core ([modelo](POSTGRES.md#qué-hay)). Su ruta interna requiere la credencial de servicio compartida y queda fuera de Swagger.

Compose inicia PostgreSQL 17.12, ejecuta `postgres-admin-migration` tras su healthcheck y arranca la API cuando termina la [migración del directorio](POSTGRES.md#configuración). La API usa `postgres:5432`; desde el ordenador, PostgreSQL está en `5433`. Los datos persisten en el volumen `postgres-data`. Las APIs no montan el `.env`; Compose pasa solo las variables necesarias. La contraseña y el cambio desde un volumen de PostgreSQL 16 se explican en [Docker Compose](../api-postgresql/README.md#docker-compose) del README.

## data-access y errors

`data-access/` es la SDK de acceso a datos: un paquete por almacén, que no es un servicio HTTP ni de Docker Compose. Las clases de error y su fábrica viven en `errors/node/` y `errors/python/`, sin catálogo propio: ni labels, ni reasons, ni mensajes. Los nombres de los paquetes y sus enlaces están en [data-access/README.md](../data-access/README.md).

## data-access/postgres

Carpeta: `data-access/postgres/`. Paquete TypeScript que valida los tipos y las reglas del core y abre PostgreSQL. Cubre `organization`, `person`, `course`, `person_course`, `role` y `person_role` en cinco módulos de negocio, y el directorio de administración en `admin-directory/`. El SQL de `src/postgres/` sigue por tabla.

Los módulos, las reglas de escritura y borrado y las pruebas, que sustituyen el driver, están en su [README](../data-access/postgres/README.md).

## api-sqlite

Carpeta: `api-sqlite/`. Servicio Flask que usa modelos Pydantic para validar el contrato antes de consultar la base.

`GET /health` llama a `check()` de `data-access/sqlite`. Las rutas internas de `teacher_sessions.py` llaman al módulo público `data_access_sqlite.teacher_sessions` para leer y guardar el estado del panel. La lectura interna `GET /teacher-sessions/attendances/by-student` proyecta la marca del identificador resuelto por la SDK sobre esas mismas sesiones. Un fallo de configuración o de acceso a la base devuelve `503`. Las rutas internas están en [Sesiones del panel](../api-sqlite/README.md#sesiones-del-panel).

El blueprint `operational_sessions.py` expone las rutas internas de `/sessions` y `/attendances`. Valida el Bearer de servicio configurado en `ATEMPO_SQLITE_SERVICE_TOKEN` y delega en la raíz pública `data_access_sqlite`. El servidor llamante conserva la credencial y autoriza a cada usuario para el recurso y la operación; `api-router` lo hace a través de la SDK en el Resumen de la organización. La consulta de una sesión y sus fichajes usa una sola transacción de lectura. [API operativa](../api-sqlite/README.md#api-operativa).

El blueprint `student_notices.py` expone las rutas internas de `/student-notices` y delega en el módulo público `data_access_sqlite.student_notices`. Comparte con `operational_sessions.py` la comprobación del Bearer de servicio, en `service_auth.py`. [Avisos de los alumnos](../api-sqlite/README.md#avisos-de-los-alumnos).

Swagger UI está en `/docs` y OpenAPI en `/docs-json`. La SDK alcanza el servicio por la red interna. `SQLITE_DATABASE_URL` apunta en Compose a `sqlite:////var/lib/atempo/api-sqlite.sqlite`; el archivo persiste en el volumen `api-sqlite-data` y el entorno virtual Linux está en `api-sqlite-venv`, independiente de `.venv`. Antes de arrancar Flask, `api-sqlite-init` aplica `sqlite/schema.sql` con los mismos volúmenes y URL. La inicialización conserva las tablas y filas del panel.

## data-access/sqlite

Carpeta: `data-access/sqlite/`. Paquete Python que abre la base de `SQLITE_DATABASE_URL`. Cubre `session` y `attendance` (instantes en ISO UTC, UUID en minúsculas, fichaje coherente con el estado) y guarda las sesiones del panel en la tabla `teacher_sessions`, los recibos de fichaje en `check_in_receipts` y los avisos de los alumnos en `student_notices`.

Las pruebas usan SQLite en memoria para el modelo operativo y en disco para la inicialización, la lectura compuesta y la persistencia del panel. El detalle está en su [README](../data-access/sqlite/README.md).

## api-rustfs

Carpeta: `api-rustfs/`. Servicio Express y TypeScript. Usa `data-access/rustfs` para acceder a RustFS. Todavía ningún servidor del proyecto llama a sus rutas de justificantes. El que se integre tendrá que autenticar a la persona, validar su acceso al aviso asociado y autorizar la acción para la ficha vinculada al UUID.

`api-rustfs` comprueba el Bearer de servicio en `PUT /justifications/{document_id}` y `GET /justifications/{document_id}` antes de leer el cuerpo o consultar el almacén. Compose pasa `ATEMPO_RUSTFS_SERVICE_TOKEN` solo a `api-rustfs`. La credencial no tiene valor predeterminado: si falta o queda vacía, esas rutas responden 503. `create-app.ts` es el único fichero que importa `data-access/rustfs` e inyecta la comprobación de salud y las operaciones de escritura y lectura. `GET /health` llama a `check()` y responde 200 `{"status":"ok"}` si RustFS y el bucket responden, o 503 `{"status":"error"}` si falla. OpenAPI está en `/docs-json`. [Contrato HTTP y configuración](../api-rustfs/README.md).

Compose conecta el servicio a `rustfs:9000` y lo arranca después de que `create-bucket` cree el bucket `justifications`. `create-bucket` no tiene perfil, así que `docker compose up` sin nombres de servicio también arranca `rustfs` y `create-bucket`. RustFS publica el puerto S3 `9000` y la consola `9001` solo en `127.0.0.1`. El volumen `rustfs-data` conserva los objetos.

## data-access/rustfs

Carpeta: `data-access/rustfs/`. Nombre npm: `@atempo/data-access-rustfs`. Paquete librería TypeScript que guarda y lee justificantes en RustFS con `@aws-sdk/client-s3` 3.943.0; el paquete npm `minio` no entra. `api-rustfs` lo usa para el diagnóstico y las operaciones de objetos.

Su API pública es `check()`, `submitJustification`, `retrieveJustification` y `checkDocumentIdTaken`. La conexión, la escritura sin sobrescritura y las pruebas están en su [README](../data-access/rustfs/README.md).

## Web y administración

El paquete `web/` contiene el portal del alumno y el panel de administración bajo `/admin`. Comparten Vite, React, TanStack Router y el tema de `atempo-ui` (`ui/src/styles/`). En desarrollo Vite proxifica `/api/*` al router del proyecto Compose `atempo`, por defecto en `localhost:3000`. Auth0 es obligatorio para ambos accesos web.

`web/src/auth/webSession.ts` llama a `/api/auth/register`, `/api/auth/login`, `/api/auth/me`, `/api/auth/refresh`, `/api/auth/logout` y `/api/auth/check-in-session` con credenciales de origen incluidas, y usa `/auth/refresh` cuando el router rechaza la credencial. Si la identidad tiene el correo verificado pero la cuenta todavía no tiene persona ni perfil de demo, el router responde `401 WEB_PROFILE_UNAVAILABLE` y el navegador omite la renovación. Con directorio persistente y correo sin verificar, `GET /auth/me` con cookie devuelve la identidad neutra `{ email, person: null }` sin perfil, sin consultar la ficha ni conceder acceso.

`web/src/session/sessionStore.ts` conserva en memoria el perfil, el correo y el estado de la comprobación. Los tokens van en cookies HttpOnly; el navegador no persiste tokens ni contraseñas. En la demo, `profesor@atempo.test` accede al área admin y `ada.lopez@clase.test` al portal del alumno. Fuera de la demo, la ficha activa del directorio determina el perfil web: `organization_admin` abre Administración, `student` abre el portal del alumno y `teacher` abre la entrada al panel instalado en Electron. Auth0 aporta la identidad. El historial del alumno usa esa sesión para consultar al router, conserva las marcas en memoria y descarta las peticiones y datos al cambiar o cerrar la sesión. Los avisos siguen la misma regla: `web/src/student/notice/studentNoticesStore.ts` los envía y los consulta al router y los guarda solo en memoria, y `main.tsx` borra los que hubiera en `localStorage`.

La web consulta la próxima clase y vincula cada fichaje y su recuperación al intento y, cuando el QR lo indica, al UUID de la sesión. Usa el recibo persistido para recuperar la confirmación.

**Crear cuenta** (`admin/SignUpForm.tsx` y `signUpStore.ts`) llama a `/api/auth/register`, que abre la sesión con perfil admin, y después a `POST /api/organizations`, que crea la organización y a esa persona como su admin. Si falla la organización, el reintento no vuelve a registrar el correo. `shared/identity.ts` tiene el patrón de correo y la normalización del documento que usan el login, el alta e **Invitar persona**.

Las invitaciones quedan diferidas a una versión posterior y no son necesarias para el primer acceso. El correo de invitación abre `/#invite=<token>`. La web retira el fragmento al abrir la pantalla. La app instalada recibe `atempo://invite#token=<token>` en el proceso principal. La persona puede entrar con su cuenta de Auth0 o crear una mediante `POST /auth/invitations/register` y verificar su correo. Desde el origen web configurado, `POST /auth/invitations/login` autentica las credenciales, verifica el correo y canjea el enlace antes de sustituir las cookies; si se rechaza la autenticación o el canje, conserva la sesión anterior. Con una sesión web existente, el canje envía `{ token, expected_email }` con la cookie. Electron obtiene su sesión Bearer con `/auth/login` y puede canjear con `{ token }`. El servidor compara el correo esperado cuando se proporciona y exige el destinatario verificado antes de consumir el enlace. Ambos abren el perfil a partir de la ficha activa devuelta.

`web/src/admin/adminStore.ts` toma la organización de la persona de `GET /auth/me` y carga su directorio, cursos y sesiones a través del cliente `AdminApi` de cada aplicación: `adminApi.ts` en la web y `desktop/src/renderer/src/admin/routerAdminApi.ts` en Electron con HTTP. Mantiene en memoria los datos de presentación y los actualiza al recibir una respuesta confirmada. Una caducidad confirmada, una salida o un cambio de cuenta invalidan las respuestas pendientes de la sesión anterior. Las invitaciones preparan fichas pendientes. El enlace abre el flujo de Auth0 y el canje en el portal web o Electron. El router conserva la ficha y cambia su estado a activa al verificar el correo del destinatario y consumir el token. Administración muestra ese estado en la siguiente lectura del directorio. Cada sesión muestra el alumnado del curso como pendiente. **Mis clases** reutiliza los detalles en modo lectura para los cursos donde la persona figura como docente principal o adicional.

Ante un 403, el store oculta el directorio, suspende las escrituras e invalida las lecturas pendientes mientras comprueba de nuevo la persona activa, su rol y su organización. En Electron con HTTP, `AdminDesktopLayout` pide la misma comprobación (`recheckAccess`) en cada entrada en Administración, antes de pintar las fichas guardadas; esa reentrada conserva las escrituras pendientes de la misma identidad. La pérdida confirmada vacía el directorio. Un fallo temporal permite reintentar. Si en la primera carga la persona no es administradora activa, el store termina en `permission-lost` cuando el cliente declara `accessGrantedAtSignIn`, como `routerAdminApi`, y en `without-organization` en los demás casos.

Las peticiones web que reciben 401 con la misma credencial comparten una renovación y cada una se repite una vez. Un rechazo confirmado de la renovación o un segundo 401 cierran la sesión. Si la renovación falla temporalmente, se conservan la planificación y el formulario.

Los textos de la administración viven en `web/src/admin/locales/es.json` y `en.json`, una sola copia para la web y Electron. `web/src/admin/adminText.tsx` no importa el módulo de idioma de ninguna aplicación: `AdminLocaleProvider` recibe `{ lang, region }` de la aplicación que enseña la administración, la web con su `useLanguageStore` (`atempo-student-lang`) y Electron con el suyo (`atempo-lang`). Sin proveedor, español con `es-ES`. `useAdminText()` rellena los huecos y elige el plural con `Intl.PluralRules`, con el español de reserva; `useAdminDate()` escribe las fechas en UTC con la región, y `SessionForm` saca los días de la semana de `Intl`. El store devuelve en `error` una clave `AdminTextKey`, y la pantalla la traduce al pintarla. Las dos cabeceras tienen el `LanguagePicker` de su aplicación; en un móvil baja a su propia línea.

El CRUD usa `PersonForm`, `CourseForm` y `SessionForm` tanto al crear como al editar. `DeleteConfirmation` muestra el efecto del borrado y exige confirmación. Las actualizaciones conservan los identificadores. Eliminar un alumno limpia sus matrículas y eliminar un curso borra sus sesiones programadas en la misma operación. Reasigna los cursos de un profesor antes de eliminarlo. La cuenta administradora se conserva. Los formularios muestran los errores de guardado y permiten reintentar.

`CourseForm` envía solo los campos editados con la versión de la ficha abierta. Si editar solo el nombre devuelve 409, el store vuelve a leer el curso y reintenta una vez si el nombre sigue siendo el original. Si una baja de curso o sesión queda incierta, el siguiente intento consulta el estado autorizado antes de retirar la ficha o volver a enviar la baja. Una baja confirmada de curso retira también sus sesiones. Un lote con fechas omitidas vuelve a consultar el calendario. El store descarta listados de otra sesión o anteriores a una mutación confirmada del mismo curso.

Si la respuesta de un lote llega después de otra mutación confirmada del mismo curso, el store no aplica sus sesiones y consulta un listado nuevo; los recuentos siguen siendo los de la respuesta. El store recuerda en memoria los envíos de una sesión única sin confirmar (sin respuesta, 5xx, 408 o 429), identificados por organización, curso, fecha, inicio, fin y aula; un 403 tampoco los descarta. Si al reintentar uno recibe 409, lee las sesiones del curso: la que coincide en esos datos se da por guardada y, sin coincidencia, devuelve el conflicto.

Las pestañas del mismo origen reciben un aviso al cambiar la sesión, por `BroadcastChannel` y por el evento `storage`. Cada pestaña invalida los datos y las respuestas pendientes de la cuenta anterior antes de consultar la identidad por cookie. Al recuperar el foco, una pestaña conserva la vista si la comprobación confirma la misma identidad; si la comprobación falla, oculta las rutas privadas y ofrece reintentar; una sesión de administración conserva la vista si solo falla temporalmente la renovación. Los pasos de comprobación están en [web/README.md](../web/README.md#probar-administración).

## UI compartida

`ui/` es el paquete `atempo-ui`, con los componentes React que comparten `desktop/`, `web/` y Storybook. Exporta su código TypeScript desde `src/index.ts`, sin paso de compilación, y declara `react` como `peerDependency`. Las apps lo instalan con `file:` y pnpm copia el paquete resolviendo React con el de cada app, así que no hay dos copias. Cada app añade `@source` de `ui/src` a su CSS para que Tailwind genere las clases del paquete.

También tiene los estilos compartidos en `ui/src/styles/`: `tokens.css` (tamaños, los dos temas, tipografía y fuentes) y `components.css` (ajustes de daisyUI y clases propias). Cada app los importa en ese orden y por ruta relativa, así un cambio se ve sin reinstalar el paquete. Tiene los botones (`Button`, `ButtonGroup`, `buttonClassName`), las etiquetas (`Badge`), los avisos (`Alert`), el spinner (`Spinner`) y los enlaces de texto (`TextLink`, `textLinkClassName`). `eslint/daisyClasses.mjs` prohíbe en las pantallas de `desktop/` y `web/` las clases de daisyUI que ya tienen componente. La historia de Storybook pinta el componente real.

Tiene la paginación y `PasswordInput`, el campo de contraseña con un botón que la muestra u oculta. `pageItems(page, pageCount, siblings)` calcula los botones (primera, última, la actual con sus vecinas y huecos, siempre la misma cantidad), `usePagination(items, pageSize)` corta una lista en el cliente y baja a la última página que existe si la lista se acorta, y `Pagination` pinta un `nav` con `ButtonGroup` y `Button`, la página actual en `primary` y `aria-current="page"`, y no pinta nada con una sola página. `ListPages` pone debajo de una lista el rango («1–10 de 45 cursos») y `Pagination`, y tampoco pinta nada con una página. Los componentes no traen textos: la app pasa los suyos con `labels`, que es obligatoria. `desktop/` y `web/` los usan.

## Almacenes

Carpetas: `postgres/`, `sqlite/`, `rustfs/`, `blockend/`.

Son almacenes y cadena, no una capa del escritorio ni del API-router. Cada una tiene un cliente solo para consultar (Drizzle Studio, Datasette, consola de RustFS, Otterscan) y documenta en su README cómo usarla en el ordenador. Compose de la raíz orquesta los mismos procesos; los perfiles quedan para las herramientas auxiliares y no son requisito para iniciar las APIs. PostgreSQL y RustFS comparten servicio y volumen de datos con sus APIs. Ninguna importa NestJS, Electron ni React. El renderer y el API-router no abren estas bases.

Hay tres bases SQLite distintas: `atempo.sqlite` (`desktop/src/main/database.ts`) es la base local del profesor, `sqlite/` es el almacén operativo de fichaje y `api-sqlite` tiene la suya en `api-sqlite-data`.

El modelo y los enlaces están en [POSTGRES.md](POSTGRES.md), [SQLITE.md](SQLITE.md), [RUSTFS.md](RUSTFS.md), [BLOCKEND.md](BLOCKEND.md) y [permanent-data.md](../permanent-data.md).

## aTempo de escritorio

La aplicación de escritorio tiene tres capas. Cada una vive en su carpeta y no hace el trabajo de las otras.

```mermaid
flowchart LR
  mainProc[MainProcess]
  sqlite[(atempo.sqlite)]
  preload[Preload]
  renderer[ReactRenderer]
  store[Zustand]
  mainProc --> sqlite
  mainProc --> preload
  preload --> renderer
  renderer --> store
```

## Proceso principal

Carpeta: `desktop/src/main/`.

Es Node, dentro de Electron. Abre la ventana y abre SQLite. `startupHash()` mira `process.argv` y elige la ruta de arranque. Si hay varios flags, gana el primero de esta lista:

1. `--dashboard` → `/student/dashboard`.
2. `--organization-dashboard` → `/organization/dashboard`.
3. `--invitation=<código>` → `/?invitation=<código>` para la invitación de demo. El código solo admite letras, números y guiones.

Sin ninguno de esos flags, carga el renderer sin hash y muestra el login. En desarrollo la ruta va detrás de `#` en `ELECTRON_RENDERER_URL`. En la app empaquetada va en la opción `hash` de `loadFile`. En los dos casos el renderer recibe `#/ruta`.

`--api-fixture=<nombre>` elige los datos del mock de la API y `--api-transport=http` cambia el mock por el transporte HTTP. main los pasa en la dirección como `?apiFixture=<nombre>` y `?apiTransport=http`: en desarrollo, detrás de `ELECTRON_RENDERER_URL`; en la app empaquetada, en la opción `query` de `loadFile`.

El handler `api:request` hace las peticiones del cliente de la API al router de `ATEMPO_API_ROUTER_URL`, con las mismas reglas de URL que el login. `routerRequest.ts` admite las rutas de Hoy, `POST /trends`, `GET /students/me/attendances` sin parámetros, `GET /students/me/next-scheduled-session` y `GET /organization/dashboard`, las dos con un único `time_zone` codificado, `POST /students/me/notices`, `GET /courses/{id}/notices` y las rutas de directorio y planificación administrativa. El proceso principal limita el acceso administrativo a la persona y la organización verificadas. Añade `Authorization: Bearer` con el Access Token guardado y responde en menos de 9,5 segundos, antes de que el renderer deje de esperar. Devuelve el estado y el cuerpo, o que no hubo respuesta. Ante `401`, las solicitudes de la misma sesión comparten la renovación y cada una se repite una vez. Solo un rechazo confirmado de la renovación o un segundo `401` cierran la sesión vigente. Un error temporal permite reintentar. Ante `403` administrativo, el proceso principal suspende el permiso y descarta las respuestas anteriores hasta comprobarlo de nuevo. Comprueba la ruta tal como la normaliza `URL.parse`, la misma que usará `fetch`, y rechaza los segmentos que, decodificados, son `.` o `..` o llevan `/` o `\`. Si la URL falta o no es segura, responde como si no hubiera respuesta.

Tras el login conectado, TanStack Router abre el panel del perfil activo de la persona verificada. **Hoy** selecciona el día y el UUID de una sesión asignada al docente. El QR de una lista abierta lleva ese UUID. `--organization-dashboard` abre el Resumen de la organización, que pide sus datos al router cuando Auth0 está configurado. La demo aislada usa su ejemplo.

Desde `desktop/`, `pnpm dev -- --organization-dashboard` abre directamente el Resumen de la organización sin credenciales.

La base usa la clase `DatabaseSync` de [`node:sqlite`](https://nodejs.org/api/sqlite.html). Electron 44 trae Node 24, y esa versión exporta `DatabaseSync`. El archivo es `atempo.sqlite`, en la carpeta de datos de Electron (`app.getPath('userData')`). Al arrancar se ejecuta `PRAGMA user_version = 1` para comprobar que el archivo abre. Los prototipos de login, invitación, alumno, panel del profesor y Resumen de la organización no leen ni escriben esa base.

## Preload

Carpeta: `desktop/src/preload/`.

Es el puente entre el proceso principal y la pantalla.

## Renderer

Carpeta: `desktop/src/renderer/`.

Es React. Pinta las pantallas de la app (login y activación de invitaciones, dashboards, escaneo, historial y próxima clase del alumno, el panel del profesor y la administración) y guarda su estado en Zustand.

El enrutado es TanStack Router con hash history. `main.tsx` crea el router con `createHashHistory` y `caseSensitive: true`, y pinta `RouterProvider`. Con `caseSensitive: true` las rutas distinguen mayúsculas: `#/Student/Dashboard` no es `/student/dashboard` y muestra el login. Cada pantalla tiene su archivo en `routes/`:

- `routes/index.tsx` → `/`: el login.
- `routes/student/dashboard.tsx` → `/student/dashboard`: el dashboard del alumno (`DashboardScreen`).
- `routes/student/next-class.tsx` → `/student/next-class`: la próxima clase del alumno (`NextClassScreen`).
- `routes/student/scan.tsx` → `/student/scan`: el registro de asistencia del alumno (`ScanScreen`).
- `routes/student/history.tsx` → `/student/history`: el historial del alumno (`HistoryScreen`).
- `routes/student/notice.tsx` → `/student/notice`: el aviso de retraso o ausencia (`NoticeScreen`).
- `routes/organization/dashboard.tsx` → `/organization/dashboard`: el Resumen de la organización (`OrganizationDashboardScreen`).
- `routes/teacher/panel.tsx` → `/teacher/panel`: el panel del profesor (`PanelScreen`).
- `routes/admin.tsx` → `/admin`: la cabecera de la administración (`AdminDesktopLayout`), con las rutas hijas de `routes/admin/`, con los mismos nombres que en la web: `/admin/` (Inicio), `/admin/people`, `/admin/courses/`, `/admin/courses/$courseId`, `/admin/sessions/$sessionId`, `/admin/my-classes/`, `/admin/my-classes/$courseId/` y `/admin/my-classes/$courseId/$sessionId`.
- `routes/__root.tsx`: la ruta raíz. Su `notFoundComponent` es el login, así que un hash que no es una ruta conocida también muestra el login.

Los textos de la interfaz están en `locales/es.json` y `locales/en.json`, sin librería de traducción. El español es el texto original: sus claves dan el tipo de `TextKey` y es la reserva si al inglés le falta un texto. `lang/languageStore.ts` guarda la elección (`es` o `en`) en `localStorage` con la clave `atempo-lang`, saca el idioma y la región de `navigator.language` y pone `<html lang>`. Sin elección guardada (`device`) sigue el sistema, y un sistema que no está en español ni en inglés sale en español. `lang/useText.ts` da `text(clave, valores)` y el hook `useText()`, que vuelve a pintar el componente al cambiar el idioma; rellena los huecos `{nombre}` y elige la forma de un plural (`one` / `other`) con `Intl.PluralRules`. `lang/format.ts` escribe fechas, horas y números con `Intl` en la región elegida, y da al calendario su `locale`. Los stores guardan la clave del texto, no el texto, para que siga al idioma. `LanguagePicker` es el grupo «Español», «English»: está en la tarjeta Idioma de Ajustes y en la tarjeta del login y de la invitación. Marca el idioma en uso, así que sin elección guardada marca el del sistema, o Español si el sistema no está en español ni en inglés. La web usa el mismo grupo.

Electron comparte las pantallas y el store de `web/src/admin/` con el alias `@web` de `electron.vite.config.ts`, que deja una sola copia de React, Zustand y TanStack Router. `tsconfig.web.json` compila `web/src/admin` con los tipos del escritorio. `admin/adminPages.tsx` lee los parámetros de cada ruta y pinta la página compartida. `AdminDesktopLayout` usa la sesión de Electron en su cabecera. En modo HTTP el store usa `admin/routerAdminApi.ts` a través del proceso principal. La persona y organización verificadas en `/auth/me` delimitan el directorio. Si se confirma la pérdida del permiso, una cuenta con perfil docente vuelve a Hoy y una cuenta exclusivamente administrativa vuelve al login. En modo demo, `admin/demoAdminApi.ts` mantiene en memoria Neoland y sus cuatro personas, con los cursos y las sesiones inicialmente vacíos.

`UnderConstructionScreen` (`underConstruction/UnderConstructionScreen.tsx`) sigue disponible como componente provisional; ninguna de las rutas actuales lo usa. Recibe la prop `title` y pinta un `h1` con ese título y el texto «En construcción».

El plugin de TanStack Router lee `routes/` y genera `routeTree.gen.ts` al lanzar `electron-vite build` o `pnpm dev`. Ese archivo se sube a git y queda fuera de eslint y de prettier. Al añadir una ruta hay que generar el árbol con uno de esos comandos antes de `pnpm typecheck`, porque `pnpm build` comprueba los tipos antes de construir.

Los paneles del login y de la invitación se pintan en el renderer y no salen de la base. El del login (`ClaimPanel`) lleva «aTempo», el `h1` «Pasar lista ya no es parte de la clase.», el `h2` «Trimestre de ejemplo» y la figura `trimesterDays` de `trimesterExample.ts`. El de la invitación (`InvitePanel`) explica qué hace aTempo sin datos de la persona: «aTempo», el `h2` «Pasar lista ya no es parte de la clase.», «Los alumnos se registran con el QR.», el `h3` «Semana de ejemplo», `weekPresence` («94 % presentes») y la figura `weekDays`, las dos de `login/weekExample.ts`. Los dos pintan su figura con `MarkChart`: una fila de puntos por día y la leyenda debajo.

El login guarda el formulario en Zustand (`loginStore.ts`). Con `ATEMPO_API_ROUTER_URL` configurada, el renderer pide la autenticación al proceso principal de Electron. Este llama al router, cifra el Access Token y el Refresh Token con `safeStorage` y mantiene los bytes cifrados solo en memoria. El renderer no recibe los tokens; recibe la identidad verificada. El proceso principal usa Bearer para `/auth/me` y compara el correo autenticado con el correo normalizado del formulario; si difieren, descarta la sesión y el login falla. Si recibe `401`, intenta un refresh y reintenta `/auth/me` una vez. Descarta la sesión si la renovación se rechaza o el reintento vuelve a dar `401`, al pulsar «Cerrar sesión» (llama a `POST /auth/logout`) o al cerrar la aplicación. La URL del router debe ser HTTPS, salvo HTTP sobre loopback de desarrollo; en Linux se rechaza el backend `basic_text` de `safeStorage`. En modo HTTP, Administración requiere una persona activa con el rol `organization_admin`. Las fichas activas de profesor y alumno abren sus paneles. Al entrar o restaurar una sesión HTTP con Auth0, Electron reconoce un alias de ejemplo solo cuando `/auth/me` incluye `demoAccount: true`. Si el campo falta, el login ordinario requiere una ficha activa y toma el perfil de su rol (`login/authenticatedSession.ts`). El docente del directorio persistente abre su panel sin la vista Hoy de ejemplo. Durante la aceptación de una invitación, el proceso principal conserva la sesión Bearer para el canje y solo abre el perfil tras confirmar la ficha activa. Sin URL del router, se usa el modo mock descrito a continuación. `validateLogin.ts` comprueba el formato del correo y los campos obligatorios. Después, `submit()` normaliza el correo con `normalizeEmail` (`trim().toLowerCase()`). La cuenta pública `admin@atempo.test` / `admin-demo` (`adminDemoAccount.ts`) abre la administración con `startSession('admin', correo)`. Si no es esa, busca primero una cuenta de profesor en `useTeacherAccountsStore` (`teacherAccounts.ts`): la pública de `teacherDemoAccount.ts`, `profesor@atempo.test` / `Profesor123!`, o una invitación activada durante ese arranque. La contraseña debe coincidir exactamente. Si coincide, abre la sesión con `startTeacherSession(correo, nombre)`, vacía el formulario (correo y contraseña) y devuelve `true`. El correo y el nombre siguen guardados en la sesión. Con Auth0, el profesor de demo confirmado por el router abre la sesión con su nombre de `teacherDemoAccount.ts`.

El alta de alumnos y profesores de una organización empieza con una invitación; el primer acceso con el correo verificado de la ficha ya la activa sin enlace. El correo abre `/#invite=<token>` en la web. El [flujo de aceptación](#web-y-administración) permite continuar en Electron con `atempo://invite#token=<token>`.

La demo de Electron usa `/?invitation=<código>`. `routes/index.tsx` valida ese parámetro de búsqueda y `LoginScreen` lo lee con `useSearch`. Sin parámetro, `LoginScreen` pinta `ClaimPanel` y `LoginForm`, sin aviso. Con el código de una invitación pendiente (`invitations.ts`), `LoginScreen` pinta `InvitePanel` y `ActivateForm` (`activateStore.ts`), en la misma disposición que `ClaimPanel` y `LoginForm`. `ActivateForm` lleva el `h1` «Hola, `<nombre de pila>`», el texto «Te han invitado a aTempo. Elige una contraseña para entrar con `<correo>`.» y el campo «Contraseña», con la pista «Al menos 8 caracteres.» debajo. Si hay error, el error sustituye a la pista. `validateActivation.ts` exige 8 caracteres o más. En la demo, «Entrar» crea la cuenta local de profesor o de alumno, abre la sesión, vacía el formulario y navega al dashboard de su perfil. Una invitación está usada si ya hay una cuenta con su correo (`isInvitationUsed`). Con un código usado o desconocido, `LoginScreen` pinta también `ClaimPanel` y `LoginForm`, y la tarjeta lleva encima de «Correo» un aviso con `role="status"`. Las casillas de `Field`, en el login y en la invitación, son `input w-full`: el sistema les da fondo `base-100` y un anillo de 1 px, así se ven sobre la tarjeta en los dos temas.

Para otros correos, busca una cuenta en `useStudentAccountsStore`: la demo `ada.lopez@clase.test` / `clase-2026` o un alumno que activó su invitación durante ese arranque, como Bruno Sanz. Si la contraseña coincide, abre su sesión con `startStudentSession(account.email)`, vacía el formulario y devuelve `true`. Cualquier fallo (correo desconocido o contraseña incorrecta, de profesor o de alumno) muestra el mismo alert de error, para no revelar qué correos tienen cuenta. Los fallos devuelven `false`, sin crear sesión, navegar ni repetir las credenciales en el aviso. En modo mock, el login no llama a la red. Al salir de la pantalla, `LoginForm` llama a `reset()` y el formulario se vacía, también tras un intento fallido.

La sesión está en `session/sessionStore.ts`. Define los tipos `Profile` (`'student'`, `'teacher'`, `'organization'` o `'admin'`) y `DashboardPath`, la función `dashboardPathForProfile(profile)` y el store de Zustand `useSessionStore`, con `profile`, `email` y `name` a `null` al arrancar. `startStudentSession(email, source)` pone el perfil de alumno y su correo; la usan el login y la activación de una invitación de alumno, y con `source: 'router'` marca la sesión de Auth0. `startTeacherSession(email, name, options?)` pone el perfil de profesor, su correo y su nombre, que el panel enseña y que firma las correcciones. `options` admite `canOpenAdministration` y `demoTeacher`, ambos con valor inicial `false`. `startSession(profile, email)` abre el perfil administrativo, con la cuenta de demo o con Auth0. Con Auth0, el login y la recuperación con `/auth/me` al arrancar eligen entre esas tres funciones en `login/authenticatedSession.ts`. `revokeAdministration()` retira el acceso administrativo y cierra la sesión de una cuenta solo administrativa. `sessionVersion` avanza al cambiar de cuenta o salir e invalida las lecturas pendientes. `endSession()` vacía los tres y pide al proceso principal que borre el token de Auth0: «Salir», en el menú de la cuenta del panel y en el inicio del alumno, la llama y vuelve al login. `clearSession()` vacía la sesión sin llamar al puente, cuando Auth0 ya la dio por caducada: Hoy la llama antes de volver al login y `main.tsx` vacía entonces el store de administración. Las cuentas mock viven en memoria: al reiniciar la app se pierden las cuentas activadas con una invitación y se restablecen los datos de ejemplo. En modo mock, la sesión se vacía al recargar el renderer. En modo Auth0, el proceso principal conserva el token cifrado mientras vive y el renderer puede recuperar la sesión con `/auth/me` tras recargar; al cerrar la aplicación se exige un login nuevo.

`dashboardPathForProfile` da la ruta de cada perfil:

- `student` → `/student/dashboard`.
- `teacher` → `/teacher/panel`.
- `organization` → `/organization/dashboard`.
- `admin` → `/admin`.

Tras un envío correcto, el login lee el perfil actualizado con `useSessionStore.getState()` y navega con `navigate({ to: dashboardPathForProfile(profile) })`. El profesor abre su panel en `/teacher/panel` y el alumno, `/student/dashboard`. Un envío fallido conserva la ruta del login.

El panel del profesor está en `desktop/src/renderer/src/panel/`. La pestaña Hoy lee las sesiones asignadas y guarda el estado de la sesión seleccionada a través del cliente de la API. Con la lista abierta, `PanelScreen` llama cada 5 segundos a `refreshAttendances` para mostrar las llegadas que los alumnos registran con `POST /check-ins` desde la web. Si queda pendiente una relectura tras una operación fallida, el mismo intervalo vuelve a pedir la sesión y la lista que corresponda a su estado, aunque la última sesión visible esté programada o cerrada. El sondeo se pausa durante un guardado. Hoy cancela las lecturas pendientes en el renderer al salir de la cuenta o al volver al login por caducidad. El siguiente inicio de sesión carga su propia lista. `pnpm run atempo` arranca Electron con `--api-transport=http`. Con ese transporte, Hoy muestra además «Avisos de la clase» (`CourseNotices.tsx`), que consulta los avisos al montarse y al recuperar el foco de la ventana y los guarda solo en el componente. Los datos de ejemplo de `roster.ts` quedan en la demo. El estado de la selección y la lista visible se guarda en Zustand, en `panelStore.ts`, dentro del renderer.

El cliente de la API está en `desktop/src/renderer/src/api/`. `client.ts` define `ApiClient`, con una función por endpoint del contrato API v1, y elige el transporte. Por defecto es el mock, `mockTransport.ts`: guarda el estado en memoria y aplica las reglas del contrato. Una sesión solo se abre si está programada y es su día; al cerrarla, los pendientes pasan a ausentes; el motivo de una corrección es opcional y, sin él, el registro guarda `reason: null`. Sus datos salen de `fixtures.ts`, que reutiliza los de `roster.ts`. `panel/apiValues.ts` traduce los valores del contrato, en inglés, a los de la pantalla. Con `--api-transport=http`, el transporte es `httpTransport.ts`: arma la ruta del contrato, la envía a main por `window.api.router.request` y convierte el cuerpo de error del contrato en `ApiError`. Un error sin `code` toma el de su estado (`400`, `401`, `403`, `429` o `503`) y, si no lo hay, `INTERNAL_ERROR`. Sin respuesta, es `NETWORK_ERROR` o, tras 10 segundos, `NETWORK_TIMEOUT`. El renderer no hace peticiones de red ni ve el token. Cancelar una petición la libera en el renderer, pero main no la aborta. El mock y las pruebas visuales siguen usando el transporte mock.

Con HTTP, la pestaña carga las sesiones asignadas y permite elegir por fecha civil y UUID. La demo genera su clase de ejemplo para el día actual del ordenador (`localDay`). Las horas de una corrección se escriben con la fecha y la zona horaria de la sesión (`atSessionTime`). «Simular llegada» y «Volver a abrir» son controles de la demo (`DemoControls`), no del contrato. Con el transporte HTTP no hay `DemoControls` y los dos botones quedan desactivados. El margen de tarde sale de la sesión (`lateMinutes`). El de Ajustes está desactivado y avisa de que no se aplica todavía. Una sesión `cancelled` se muestra como cancelada y no deja corregir.

Antes de abrir, la lista sale de los alumnos del curso (`listCourseStudents`). Con la lista abierta o cerrada, sale de los registros de asistencia (`listAttendances`).

Con la lista abierta, el store pide el código a `getCheckInCode`. `SessionQr` dibuja con `uqr` el enlace al portal. En asistencia conectada, `checkInUrlFor` incluye el UUID de la sesión y el código de seis cifras. Debajo muestra el código y la cuenta atrás hasta `expiresAt`. `panel/studentSite.ts` toma el sitio de `VITE_STUDENT_SITE_URL` (tipo en `env.d.ts`); sin ella, o vacía, es `http://localhost:5191`. El QR va siempre oscuro sobre claro (`.class-qr` en `app.css`, con `light-dark()`) para leerse en los dos temas. Al caducar el código, pide uno nuevo. Si la petición falla, lo vuelve a pedir a los 5 segundos; sin código, muestra «Pidiendo el código…». No se renueva mientras se abre o se cierra la lista. El servidor emite el código de la lista conectada y decide su vigencia con su reloj. El portal envía el código y el UUID del enlace al router con `POST /check-ins`. La demo conserva su código de plantilla. Un intervalo actualiza la cuenta; `visibilitychange` y `focus` la recuperan sin reproducir ticks perdidos. Al cerrar la lista, salir de Hoy o abrir una ficha, el componente se desmonta y limpia el intervalo y las escuchas.

«Simular llegada» hace llegar al siguiente alumno pendiente, en el orden de la lista, a su hora de `todayEntry`. El mock aplica las reglas de `POST /check-ins`: Tarde si la hora pasa del inicio más `lateMinutes`, con `arrivalStatus` de `api/attendanceRules.ts`, que usa `statusForArrival`, la misma regla que el alumno. Una llegada repetida no cambia el registro. Mientras la última escritura del registro sea su propia llegada (`checkedInByStudent`), el alumno no puede pasar a Ausente.

Con la lista abierta o cerrada, el profesor corrige la marca o la hora de entrada de un alumno. Cada corrección abre `CorrectionReasonDialog`, un diálogo provisional con el motivo opcional («Motivo · recomendado»), y se envía con `correctAttendance`; sin motivo, la petición va sin `reason`. Elegir la marca que ya tiene no abre el diálogo. Cada cambio de marca guardado entra en `changes` (`MarkChange`: de qué a qué, motivo, quién y cuándo), igual que las correcciones de Sesiones, y se lee al pasar por encima del estado. Mientras se guarda una corrección, no se puede cancelar ni empezar otra. Si guardarla falla por la red, el servidor o la validación, el diálogo sigue abierto con el motivo escrito y muestra el error; tras un `404` o un `409` se cierra y la pestaña vuelve a leer la clase. Corregir la hora vuelve a calcular Presente o Tarde con la misma regla. Solo un alumno Presente o Tarde tiene hora; una marca puesta a mano llega sin hora.

Los errores siguen la sección «Errores» del contrato. `ApiError` lleva `statusCode`, `error`, `code`, `message` y, en validación, `details`. Un error de conexión tiene `statusCode` 0. `withRequestRules`, en `client.ts`, envuelve cualquier transporte: corta y aborta una petición sin respuesta a los 10 segundos (`NETWORK_TIMEOUT`), acepta una señal para cancelarla (`REQUEST_CANCELLED`) y repite una vez una lectura que falla por la conexión. Una escritura nunca se repite.

Si una operación falla, la pestaña enseña el mensaje que corresponde a su `code` y conserva la marca. Tras un `409`, un `404` o un error de conexión, vuelve a leer la clase para conocer el estado guardado. Si falla esa relectura o el sondeo de asistencias, Hoy mantiene los últimos datos y muestra un solo aviso de actualización pendiente. El aviso convive con el error de la operación en la vista activa y desaparece cuando se recupera la lectura pendiente. Las cancelaciones esperadas se omiten. Un `401` en la carga inicial, en una operación o al pedir el código del QR vacía la pestaña y devuelve al profesor al login. Si falla la primera lectura, la pestaña ofrece «Reintentar».

`--api-fixture` elige la fixture del mock: `success`, `empty`, `denied`, `unauthenticated`, `network`, `timeout`, `server-error`, `conflict`, `expired-code` o `code-unavailable`. No se aplica con `--api-transport=http`.

Con la lista cerrada (Hoy después de «Cerrar lista» y todas las sesiones pasadas), el menú de estado sigue activo, pero elegir otro estado abre «Cambiar a …» (`CorrectionDialog`, en `markCorrection.tsx`), con el motivo opcional. `correctSessionMark` solo acepta Presente, Tarde o Ausente, distinto del actual; una llegada aceptada por el lector tampoco pasa a Ausente después de cerrar. Cada cambio se añade a `changes` con la sesión, el alumno, el estado anterior y el nuevo, el motivo (vacío si no hay), el nombre del profesor de la sesión y la hora (`principles.md`, sección 11). Al pasar el ratón por encima del estado, o al llevarle el foco con el teclado, la nota de `MarkControl` enseña esos cambios, del más reciente al más antiguo, y el justificante si es una ausencia. La nota empieza en el borde de abajo de la zona del estado, sin hueco: el espacio de arriba es parte de la nota. Se cierra 300 ms después de que el ratón o el foco salgan del estado y de la nota, así que el ratón pasa del estado a la nota sin cerrarla. Los lectores de pantalla leen cada cambio (de qué estado a cuál, el motivo y quién) en un `sr-only`. Un cambio sin motivo no enseña esa línea. Un Ausente corregido en una sesión pasada no enseña hora de entrada. Con el transporte HTTP de demo, el router guarda en memoria aislada la sesión y el registro vigente de asistencia, incluidos los datos de la última corrección. El panel mantiene en memoria el historial de cambios de marca (`changes`) que muestra en la nota del estado.

Las pantallas de detalle del panel (una sesión, la ficha de un alumno) tienen arriba un botón que vuelve a la anterior y dice a cuál: «Sesiones», «Hoy», «Estadísticas» o la fecha de la sesión (`navigation/BackButton.tsx`). Las secciones de la barra lateral no lo tienen.

Los datos de Estadísticas dependen del transporte. Sin router, `StatsView` y la ficha de ejemplo salen de `roster.ts`. Con `--api-transport=http`, `ConnectedStatsView` y `ConnectedStudentFile` salen del router: `courseStatsApi.ts` lee las sesiones del docente, los alumnos del curso elegido y la asistencia de sus sesiones abiertas y cerradas, con un máximo de 4 peticiones de asistencia a la vez. `courseStats.ts` convierte unos u otros datos al mismo modelo, sin entrada ni salida. `courseStatsStore.ts` guarda en memoria el curso elegido y sus datos, los vuelve a leer al entrar en Estadísticas y al cambiar de curso y se vacía al cambiar de sesión. La ficha conectada lee además los avisos del curso y enseña los del alumno.

Estadísticas tiene dos secciones, «Tabla» y «Tendencias», que se eligen con pestañas (`statsSection` en `panelStore.ts`). «Tendencias» (`TrendsView.tsx`) pide a la IA los patrones de asistencia de toda la clase o de un alumno. `trends.ts` reúne los registros `{ student, date, status }` de todo el histórico, sin aplicar el filtro de fechas. En la demo salen de `roster.ts`, sin las sesiones canceladas y con las marcas guardadas en el panel por encima de las de la sesión; con conexión, de las sesiones cerradas del curso elegido, y `student` es el `studentId`. Con menos de 4 sesiones celebradas (clase) o 4 registros (alumno) no llama a la IA y la vista muestra «sin información suficiente» (`trends.insufficientClass` o `trends.insufficient`). Antes de enviar, `pseudonymizeInput` cambia cada nombre o `studentId` por «alumno N», con N según el orden en la lista de `roster.ts` o del curso, y el mapa de alias (`aliasMap`) queda solo en la memoria del renderer. A `POST /trends` llegan únicamente alias, fechas y estados, por `window.api.router.request`, sin pasar por el cliente de la API ni por el transporte mock. Valida la respuesta (`period` con fechas que existen en el calendario, con `isCalendarDate`, la copia local del criterio de `parseDateOnly` porque el renderer no importa `atempo-sdk`, y `patterns` con `title` y `explanation`), `revealAliases` devuelve los nombres reales a los textos y la vista muestra el periodo y la lista de patrones, o los estados de carga, sin datos, sin patrones y error con «Reintentar». Cada cambio de vista, de alumno o de marcas vuelve a pedir los patrones.

Las listas de datos enseñan 10 elementos por página con `usePagination` y `ListPages` de `atempo-ui`: Sesiones, el historial y la sección «Justificantes» de la ficha del alumno (`StudentHistory` y `StudentJustifications`), el modal de justificantes del curso (`JustificationAccess`), los avisos de Hoy y los cursos y los alumnos que revisar de la organización en el escritorio; Personas, Cursos y las sesiones y los alumnos de un curso en la administración; y las clases y los avisos de Resumen en la web del alumno. Con más de una página, debajo de la lista salen «desde–hasta de total …» y los botones; con una sola, solo la lista. `PagedListFooter`, en `desktop/` y en `web/`, traduce esos textos; en la administración lo hace `AdminListPages` (`web/src/admin/adminUi.tsx`), con los textos y el formato de números del idioma de la administración. La lista de una sesión y Estadísticas no van por páginas: el profesor marca y compara la clase entera.

Abajo en la barra lateral, `AccountMenu` (`panel/AccountMenu.tsx`) enseña el avatar de 32 px, el nombre del profesor y «Profesor». Al pulsar esa fila se abre hacia arriba un menú con «Ajustes», «Cambiar contraseña» (sin Auth0) y «Cerrar sesión». Ajustes no está en la navegación de secciones: se abre desde este menú y, como las secciones, no tiene botón de volver. Es un `details` `dropdown dropdown-top`: se cierra al pulsar otra vez, al pulsar fuera o con Escape, que devuelve el foco al nombre. `ui/src/styles/components.css` oculta el `.dropdown-content` de un `details.dropdown` sin `[open]` y quita el marcador del `summary`.

El menú de estado se puede usar con teclado: al abrirlo, el foco pasa a la primera opción; Tab recorre las opciones; al elegir una o pulsar Escape, el foco vuelve al botón de la fila. Se cierra si el foco o un clic van a otro control, al desplazar y al cambiar el tamaño de la ventana.

`demoArrivals` conserva únicamente los índices con llegada simulada aceptada. Para esas filas de Hoy, `MarkControl` omite Ausente y `setMark` rechaza Ausente/Pendiente; siguen permitidas las correcciones de Presente/Tarde y hora. Las demás filas y los controles históricos mantienen sus opciones. Cerrar y volver a abrir conservan marcas, horas y evidencia de llegada; `openSession` inicia una sesión nueva y vacía los tres registros. Cancelar el cierre conserva el periodo abierto.

El Resumen de la organización vive en `organization/`. `OrganizationDashboardScreen.tsx` elige el modo según la sesión. Sin Auth0 (`authConfigured === false`) pinta los datos ficticios tipados de `organizationExample.ts`, con la insignia de prototipo. Con Auth0 y una persona con acceso administrativo, `useOrganizationDashboard.ts` pide `GET /organization/dashboard` a través de `api:request` mediante `organizationDashboardApi.ts`, que valida la forma del cuerpo, y la pantalla pinta lo que responde el router, sin insignia ni ejemplo. `OrganizationDashboardStatus.tsx` pinta la carga (`role="status"`), el estado vacío de una organización sin cursos ni estudiantes, el fallo con reintento y el aviso de acceso, que sale también sin sesión y ante un `403`; un `401` vacía la sesión y vuelve al login. El hook descarta las respuestas al cambiar de sesión o salir, y la respuesta no se guarda fuera de la pantalla. `main.tsx` no pinta la ruta mientras se comprueba la sesión. En la administración con transporte HTTP, `AdminDesktopLayout` enlaza al Resumen, y el Resumen real enlaza de vuelta a `/admin`. El renderer no calcula asistencia: pinta lo que calcula la SDK. Lo que el router no envía no se inventa: la línea de justificadas se oculta sin ellas y el bloque de pendientes se adapta a los tipos que llegan, con una nota de lo no contado.

La única métrica global es el número de estudiantes distintos con al menos 3 ausencias no justificadas en las últimas 5 sesiones o al menos 4 retrasos en las últimas 6. Quien cumple los dos patrones cuenta una sola vez. Cuando hay justificantes o correcciones pendientes, un único aviso lo explica y los cursos y estudiantes afectados lo indican. Las áreas futuras de la navegación son solo texto.

Las cuentas de alumno de la demo aislada viven en `student/studentAccounts.ts`, en el store de Zustand `useStudentAccountsStore`. Al arrancar tiene la cuenta de ejemplo de `student/studentExample.ts`, Ada López, con su historial de clases. `findByEmail` y `recordEntry` comparan el correo sin espacios a los lados y sin distinguir mayúsculas (`normalizeEmail`). `addAccount` crea una cuenta sin clases. `recordEntry` pone una clase la primera del historial y no repite una clase que ya está. Nada de esto sale de la base.

`useCurrentStudent()`, en `student/studentAccounts.ts`, busca en el store la cuenta asociada al correo de la sesión con `normalizeEmail`. En la demo aislada (`authConfigured === false`), `#/student/dashboard`, `#/student/next-class`, `#/student/scan`, `#/student/history` y `#/student/notice` permiten entrar con la cuenta de ejemplo de Ada López si se abren sin sesión. Con Auth0 configurado, la restauración vuelve al login si falta una sesión. Si el perfil activo es de profesor o el correo carece de cuenta de alumno, el selector da `null` y esas pantallas muestran `NoStudentSession` («No hay una sesión de alumno»).

`student/studentExample.ts` también tiene la clase de hoy (Mié 11 nov, 09:00), el margen de tarde (`lateMinutes`, 10 minutos) y las lecturas de ejemplo del QR. `student/attendanceStatus.ts` define el tipo `AttendanceStatus` (`'presente'`, `'tarde'`, `'ausente'` o `'justificado'`), sus textos en `statusLabelKey` y `statusForArrival(arrival, start, lateMinutes)`, que da `'presente'` si la llegada es como mucho `start` más el margen y `'tarde'` si es después.

Las pantallas del alumno viven en `student/` y usan `useCurrentStudent()`:

- `student/dashboard/DashboardScreen.tsx` saluda con «Bienvenido» y el nombre de la cuenta. «Salir» cierra la sesión y vuelve al login. «Registrar asistencia» navega a `/student/scan`, «Resumen de asistencia» a `/student/history` y «Próxima clase» a `/student/next-class`, con `navigate()` de `useNavigate()`. «Avisar de retrasos o ausencias» navega a `/student/notice`, donde `student/notice/NoticeScreen.tsx` envía el aviso al router.
- `student/next-class/NextClassScreen.tsx` consulta la planificación mediante `api:request` al abrirse y muestra el curso, el día y la hora de inicio. Anuncia la carga, ofrece un reintento si falla la lectura y descarta las respuestas pendientes al salir, cambiar de sesión o volver a consultar. En la demo aislada muestra el estado vacío.
- `student/scan/ScanScreen.tsx` ofrece al alumno autenticado un enlace al portal web para registrar su asistencia. En la demo aislada muestra la clase de hoy y el botón «Escanear», que abre el lector en un `dialog` de daisyUI. El lector no usa la cámara: ofrece las lecturas de ejemplo y «Cerrar»; «Cerrar» o el fondo lo cierran sin cambiar nada. Al elegir una lectura se cierra el lector y la pantalla muestra el resultado en un `alert` con `role="status"`:
  - Código de otra clase: «Este código no es de esta clase.» El historial no cambia.
  - La clase de hoy ya está en el historial: «Ya registraste tu entrada a las HH:MM.», con la hora de la primera lectura.
  - Si no: calcula el estado con `statusForArrival`, guarda la clase con `recordEntry` y muestra el estado y la hora, por ejemplo «Presente · 08:58».
- `student/history/HistoryScreen.tsx` consulta el historial autenticado a través de `api:request` al abrirse y al recuperar el foco. Descarta las respuestas de una sesión anterior y vuelve al login si el router termina con `401`. En la demo aislada toma las clases de ejemplo del store. La vista muestra una lista con la fecha de cada clase, la hora de entrada («—» cuando falta) y el estado con un indicador de color. Si la lista está vacía, muestra «Todavía no tienes clases.»

Próxima clase, escaneo e historial tienen un enlace «Volver» a `/student/dashboard`.

## Pruebas de escritorio

Las suites Playwright lanzan el build real a través de `desktop/tests/helpers/electron.ts`. El arnés de tests comprueba la fuente y el build antes del arranque e instala guardas nativas antes de cargar el main. En macOS mantiene las ventanas ocultas, bloquea su activación y vigila el primer plano y el cierre de los procesos propios, con auditoría persistente. Aborta si no puede observar o mantener esas condiciones; no admite un arranque visible. El smoke obligatorio y los comandos están en [desktop/README.md](../desktop/README.md#visual-test).

El arnés vive exclusivamente en `desktop/tests/`: el arranque normal y las capas de la aplicación conservan su comportamiento.

## Entorno de instalación

Docker instala lo que el proyecto necesita con versiones comunes para el equipo: Node 24.22.3, pnpm 10.33.0 y APM 0.39.2. La imagen también instala Python 3.13 para ejecutar `api-sqlite/`; APM conserva además su propio Python integrado. La instalación se define en `Dockerfile`, `docker-compose.yml` y `docker/setup.sh`.

- La imagen parte de `node:24.22.3-trixie`. El binario oficial de APM se comprueba con su SHA-256. Python 3.13 y su soporte de venv se instalan desde un snapshot Debian fijado.
- `apt-snapshot-install` desactiva la caducidad (`Valid-Until`) solo en su `apt-get update` del snapshot; la firma se sigue comprobando. Los `Release` de `trixie-updates` y `trixie-security` caducan unos siete días después de publicarse: sin eso, la construcción fallaría pocos días después de fijar la fecha, o el mismo día con una fecha antigua.
- Las correcciones de seguridad de Debian solo llegan al subir `DEBIAN_SNAPSHOT`. El workflow `debian-snapshot.yml` lee el `Dockerfile` de `staging` el día 1 de cada mes y abre una issue `chore` si la fecha tiene más de 30 días.
- `setup` ejecuta `apm install`, instala con lockfiles los paquetes Node de `ui/`, escritorio, Storybook, `sdk/`, las APIs (con `api-postgresql/` también las de `data-access/postgres/` y `errors/node/`, y con `api-rustfs/` las de `data-access/rustfs/` y `errors/node/`), `blockend/` y `postgres/` (volumen `sdk-node-modules` para `sdk/` y `ui-node-modules` para `ui/`, que se instala antes que las apps), compila `sdk/` y prepara el venv de `api-sqlite/`, donde instala en una orden `errors/python/` y `data-access/sqlite/` como editables y `api-sqlite/`.
- Las skills y agentes de delivery-workflow quedan en la carpeta del proyecto para OpenCode, Codex y Claude Code.
- Los `node_modules` y el venv Python viven en volúmenes Docker separados por paquete; pnpm comparte su caché. Compose los crea vacíos y de root. `docker/entrypoint.sh` deja del usuario `node` cada carpeta cuya raíz no lo es (un volumen nuevo, en su primer arranque) y el comando sigue con ese usuario. No recorre los volúmenes que ya son de `node`; el README explica cómo forzarlo. Las dependencias Linux no se mezclan con las del ordenador.
- [docker/dependency-folders.txt](../docker/dependency-folders.txt) es la lista de esas carpetas y de la caché de pnpm. El `Dockerfile` las crea a partir de ella y la copia a la imagen; el entrypoint lee esa copia. La carpeta `/var/lib/atempo` guarda datos, no dependencias, y queda fuera de la lista: el `Dockerfile` y el entrypoint la nombran por separado.
- El servicio `setup` y el Dev Container declaran un montaje por cada carpeta de la lista; los demás servicios de Compose montan las que usan. [Un test](../tests/docker-dependency-folders/dependency-folders.test.mjs) comprueba que `setup` y el Dev Container montan toda la lista y que ningún servicio monta dependencias fuera de ella. En las pull requests a `staging`, el workflow `workstation-test` ejecuta este test antes de instalar y, después, comprueba con la lista que sus carpetas bajo `/work` no tengan contenido en el checkout. El test también se lanza en el ordenador desde la raíz, con Node y Docker Compose: `node --test tests/docker-dependency-folders/dependency-folders.test.mjs`.
- Compose sirve Storybook en 6006 y [las APIs](#api-sdk-y-persistencia). Cada API monta su paquete y los que enlaza: `api-router`, `sdk/`; `api-postgresql`, `data-access/postgres/` y `errors/node/`; `api-rustfs`, `data-access/rustfs/` y `errors/node/`; `api-sqlite`, `data-access/sqlite/` y `errors/python/`.
- Compose también ofrece perfiles para PostgreSQL operativo, SQLite operativo y blockend, documentados en el README. `desktop` ejecuta las comprobaciones de su paquete y `blockend` las de Hardhat.
- El workflow `.github/workflows/workstation-test.yml` valida la instalación limpia y repetida, las APIs y sus datos persistentes en Ubuntu.
- `desktop-gui`, opcional, usa la etapa gráfica del Dockerfile, con librerías fijadas desde un snapshot Debian. Abre Electron en el servidor X11 del ordenador y se activa con el perfil `gui`.
- Los hooks de `.githooks/` ejecutan `setup` tras pull, cambio de rama o rebase cuando cambia alguno de los ficheros que vigila [run-setup.sh](../.githooks/run-setup.sh) o faltan las skills instaladas. Reconstruyen la imagen si hace falta; si Docker no está en marcha, avisan y git continúa.

Docker es el instalador, no el entorno de trabajo. Cursor y Codex se usan sobre todo desde sus apps de escritorio, y esas apps trabajan sobre la carpeta del ordenador: el agente lanza allí sus comandos, no dentro de un contenedor. Por eso cada ordenador sigue necesitando `git`, `gh`, Node y bash para el flujo de delivery-workflow, y la ventana de Electron se abre en el ordenador. `desktop-gui` puede abrirla desde Docker en la pantalla del ordenador, a través de X11, pero es opcional y experimental.

Se descartó trabajar dentro de un Dev Container:

|                                | Docker como instalador                                  | Dev Container                                          |
| ------------------------------ | ------------------------------------------------------- | ------------------------------------------------------ |
| App de escritorio de Codex     | Funciona                                                | No abre proyectos dentro de un contenedor              |
| App de escritorio de Cursor    | Funciona                                                | Con su extensión de Dev Containers, que falla a menudo |
| Ventana de Electron            | En el ordenador, o desde Docker con `desktop-gui` y X11 | Sin pantalla dentro del contenedor                     |
| Lo que necesita cada ordenador | Docker, git, `gh`, Node y bash                          | Docker y git                                           |
| Windows                        | WSL o Git Bash para el flujo                            | Resuelto: el contenedor es Linux                       |

`.devcontainer/devcontainer.json` usa la etapa `devcontainer` del `Dockerfile` para quien pueda abrir un Dev Container. Es opcional. Arranca con `init`: el proceso 1 es el `init` de Docker, que reenvía las señales al comando del contenedor y recoge los procesos huérfanos. La etapa añade a la imagen base `CMD ["sleep", "infinity"]`: el entrypoint necesita un comando y este deja el contenedor en marcha. Va aparte para que los servicios de Compose que usan `base` sigan sin comando propio.

## Mapa de capas

El relato de arriba fija el flujo y las rutas. Estas tablas solo nombran el rol de las carpetas que ya existen. Las cuatro capas de la guía se aplican en `sdk/`. El resto de partes deja el dominio en la SDK o en el relato de escritorio y web.

### `sdk/`

| Rol | Ruta o glob | Notas |
| --- | --- | --- |
| Presentación | — | Este paquete no expone HTTP |
| Aplicación | `sdk/src/application/*.ts` | Casos de uso. `teacher-sessions.ts` aplica las operaciones del panel y coordina las escrituras por revisión |
| Dominio | `sdk/src/domain/` | Tipos, reglas y puertos |
| Infraestructura | `sdk/src/infrastructure/` | Repositorios en memoria, clientes de health de PostgreSQL y de Groq y adaptadores HTTP del directorio, de las sesiones del panel, de la API operativa y de los avisos |
| Shared | `sdk/src/shared/` | `Result` y `AppError` |
| Platform | — | No hay carpeta |
| Raíz de composición | `sdk/src/composition/` | `sdk/src/index.ts` reexporta la API pública |
| Pruebas | `sdk/src/**/*.spec.ts` | Jest |

### `api-router/`

| Rol | Ruta o glob | Notas |
| --- | --- | --- |
| Presentación | `api-router/src/**/*.controller.ts`, `api-router/src/**/*.dto.ts`, `api-router/src/contract/`, `api-router/src/shared/bearer.guard.ts`, `api-router/src/auth/admin-directory.guard.ts`, `api-router/src/auth/directory-authorization.ts`, `api-router/src/auth/web-origin.ts`, `api-router/src/auth/auth-api-docs.ts` | Valida la forma, llama a un caso de uso de la SDK y traduce `AppError`. `web-origin.ts` comprueba el origen web y `auth-api-docs.ts` guarda los textos de OpenAPI de `/auth` |
| Aplicación | `api-router/src/auth/auth.service.ts`, `api-router/src/auth/web-session.service.ts`, `api-router/src/auth/after-auth-result.ts`, `api-router/src/auth/identity-provider.ts` | Servicios de autenticación y puerto `IdentityProvider`. El resto de casos de uso viven en `sdk/src/application/` |
| Dominio | — | Vive en `sdk/src/domain/` |
| Infraestructura | `api-router/src/auth/auth0-*.ts` | Cliente de Auth0, configuración, verificación del token y caché de claves de firma. No abre PostgreSQL ni RustFS |
| Shared | `api-router/src/shared/` | Cookie, token de la SDK y guard de Bearer |
| Platform | — | No hay carpeta |
| Raíz de composición | `api-router/src/main.ts`, `api-router/src/configure-app.ts`, `api-router/src/app.module.ts`, `api-router/src/shared/atempo-sdk.module.ts`, `api-router/src/auth/auth.module.ts` | Crea la SDK con `createSdk({ readGroqConfig, adminState })` en `AtempoSdkModule`; `auth.module.ts` importa `AtempoSdkModule`, que es global en `AppModule`, y conecta `IdentityProvider` con `Auth0IdentityProvider` |
| Configuración | `api-router/src/config/groq.config.ts` | Lee `GROQ_API_KEY` y `GROQ_MODEL` |
| Pruebas | `api-router/test/*.e2e-spec.ts` | Jest y supertest |

Los services Nest de `organization/`, `person/`, `course/` y `attendance/` adaptan las peticiones a operaciones de la SDK. Los services de `auth/` son de aplicación: orquestan Auth0 y `afterAuth`. `auth.service.ts` y `web-session.service.ts` importan DTOs de presentación; la excepción está anotada en «Excepciones y decisiones».

La SDK decide el [perfil web](#sdk-de-dominio) y normaliza el correo; el router recibe la SDK inyectada (`ATEMPO_SDK`) y traduce el resultado a HTTP. Auth0, la verificación del JWT, las cookies, el origen web y la sesión web se quedan en el router.

### `api-postgresql/`

| Rol | Ruta o glob | Notas |
| --- | --- | --- |
| Presentación | `api-postgresql/src/**/*.controller.ts`, `api-postgresql/src/**/*.dto.ts`, `api-postgresql/src/admin-directory/admin-directory.guard.ts`, `api-postgresql/src/admin-directory/admin-directory-validation.ts`, `api-postgresql/src/domain-error.filter.ts` | HTTP, ValidationPipe y traducción de errores |
| Aplicación | `api-postgresql/src/**/*.service.ts`, `api-postgresql/src/**/*.repository.ts` y `api-postgresql/src/health/database-check.ts`, salvo `postgres/` | Pasa la petición al contrato |
| Dominio | — | La constitución deja las reglas de negocio fuera de este servicio |
| Infraestructura | `api-postgresql/src/postgres/` | `data-access/postgres`, con `DATABASE_URL` |
| Shared | `api-postgresql/src/shared/` | Descripción de un fallo para el log |
| Platform | — | No hay carpeta |
| Raíz de composición | `api-postgresql/src/main.ts`, `api-postgresql/src/**/*.module.ts`, `api-postgresql/src/configure-app.ts` | Puerto 3001 y Swagger en `/docs`; cada `*.module.ts` conecta su contrato con la implementación |
| Pruebas | `api-postgresql/test/*.e2e-spec.ts` | Jest y supertest; los e2e sustituyen los contratos. `test/db/` usa PostgreSQL |

### `api-sqlite/` y `api-rustfs/`

| Rol | Ruta o glob | Notas |
| --- | --- | --- |
| Presentación | `api-sqlite/api_sqlite/{health,teacher_sessions,operational_sessions,student_notices,service_auth}.py`, `api-rustfs/src/{health,justifications,openapi}/` | Flask valida las peticiones y usa las interfaces públicas del paquete de datos (R-PRE-04). Express recibe los puertos `StorageCheck` y `JustificationStorage`, valida el Bearer de servicio y traduce las respuestas HTTP |
| Infraestructura | `data-access/sqlite/`, `data-access/rustfs/` | Los paquetes abren SQLite y RustFS, respectivamente |
| Shared | `api-rustfs/src/shared/` | Descripción de un fallo para el log |
| Raíz de composición | `api-sqlite/api_sqlite/{app,__main__}.py`, `api-rustfs/src/{main,create-app}.ts` | Flask registra los blueprints de health, de sesiones del panel, de la API operativa y de avisos. En RustFS, `main.ts` lee la credencial y `create-app.ts` importa el paquete de datos e inyecta el diagnóstico, la escritura y la lectura |
| Pruebas | `api-sqlite/tests/`, `api-rustfs/test/` | Health y persistencia de sesiones del panel, de la API operativa y de los avisos en SQLite. En `api-sqlite`, también la estructura del paquete (`test_structure.py`). En `api-rustfs`, health, justificantes por HTTP, OpenAPI, `describeFailure` y la frontera con el cliente S3 |

### Escritorio y web

La sección «aTempo de escritorio» fija proceso principal (`desktop/src/main/`), preload (`desktop/src/preload/`) y renderer (`desktop/src/renderer/`). `web/src/` es el portal y el prototipo admin. Esas partes no usan las cuatro carpetas de `sdk/`.

## Módulos

- `sdk/`: un directorio (organización, persona, curso, matrícula, sesión y asistencia) repartido por capas, no por `modules/<nombre>`. La API pública es `sdk/src/index.ts`.
- `api-router/`: un módulo Nest por carpeta (`auth`, `organization`, `person`, `course`, `trends`, `health`, `attendance`, `mock-api`). Cada controller es la API HTTP de ese módulo.
- `api-postgresql/`: un módulo Nest por recurso del core (`person`, `course`, `organization`, `person-role`, `person-course`) más `admin-directory`, `health` y `postgres`; `shared/` guarda lo que usan varias capas.
- Cómo se reconoce un módulo: la carpeta de primer nivel dentro de `src/` (o `api_sqlite/` en Flask).

## Framework

| Ruta impuesta | Rol | Restricción |
| --- | --- | --- |
| `api-router/src/**/*.controller.ts`, `api-postgresql/src/**/*.controller.ts` | Presentación | NestJS 11. El controller delega; no abre SQL ni reimplementa la SDK |
| `api-router/src/main.ts`, `api-postgresql/src/main.ts` | Raíz | Arranque Nest |
| `desktop/src/main/`, `desktop/src/preload/`, `desktop/src/renderer/` | Las tres capas ya descritas | Electron, React, TanStack Router |
| `web/src/` | Presentación | Vite y React |
| `api-sqlite/api_sqlite/` | Presentación del servicio Flask | Pydantic; la base, a través de `data-access/sqlite` |
| `api-rustfs/src/` | Presentación y raíz Express | RustFS solo a través de `@atempo/data-access-rustfs` |

## Intensidad y organización

- Intensidad:
  - `sdk` curso, persona y organización: completa. Ya hay reglas: texto no vacío, `end_at > start_at`, unicidad y formato de `contract_address` en curso; roles y unicidad en persona y organización.
  - `sdk` sesión y asistencia: completa. Abrir y cerrar la sesión, el código del QR, la llegada y la corrección son funciones puras de `sdk/src/domain/` (`class-session.ts`, `check-in-code.ts`, `arrival.ts`, `attendance-correction.ts` y `attendance-record.ts`). La aplicación las llama con el estado que lee de `TeacherSessionRepository`. El adaptador HTTP persiste el resultado mediante `api-sqlite`.
  - `sdk` avisos: completa. Las reglas están en `sdk/src/domain/class-notice.ts` y los casos de uso guardan y leen con el puerto `ClassNoticeRepository`.
  - `api-router`: ligera en negocio. Traduce HTTP y llama a la SDK. `src/attendance/` sirve el contrato del panel, del alumno y de los avisos. Delega en la SDK las reglas y el acceso al estado. El panel de ejemplo y el autoservicio persistente usan listas separadas.
  - `api-postgresql`: ligera. Persistencia de filas; las reglas de negocio quedan en la SDK.
  - `api-sqlite` y `api-rustfs`: ligera. Flask sirve el health, la persistencia del panel y la API operativa. Express sirve el health y el contrato interno de objetos.
  - `desktop` y `web`: la guía de cuatro capas no se aplica encima del mapa que este documento ya tiene.
- Organización: en `sdk`, por capa. En los Nest, por módulo de carpeta y, dentro, controller, service y dto.
- Nombres de archivo: los que ya usa cada paquete (`create-course.ts`, `organization-courses.controller.ts`, `course.service.ts`).
- Unidades por archivo: un caso de uso por archivo en `sdk/src/application/`. `teacher-sessions.ts` agrupa las operaciones del panel que comparten la escritura por revisión.

## Estilo de los casos de uso

Funciones fábrica. `createCreateCourse` devuelve `createCourse`. El mismo patrón vale para el resto de casos de uso de `sdk/src/application/`. No hay clases de caso de uso.

## Vocabulario de operaciones

Verbos del negocio con los que se nombran casos de uso, métodos, rutas y clientes de API (R-EST-09, R-EST-10). Antes de nombrar una operación, busca aquí su término; si no está, añádelo.

- Verbo de lectura: `get` para un elemento por su id y `list` para varios. `find` solo cuando el resultado puede no existir.

| Módulo | Operación | Qué significa en el negocio | Caso de uso y ruta |
| --- | --- | --- | --- |
| Autenticación | `register` | Dar de alta una cuenta en Auth0 y abrir su sesión | `AuthService.register`, `POST /auth/register` |
| Autenticación | `signUp` | Crear la cuenta en el proveedor de identidad, sin abrir sesión | `IdentityProvider.signUp` |
| Autenticación | `login` | Abrir sesión con correo y contraseña | `AuthService.login`, `POST /auth/login` |
| Autenticación | `exchangeCredentials` | Cambiar correo y contraseña por tokens en el proveedor de identidad | `IdentityProvider.exchangeCredentials` |
| Autenticación | `refresh` | Renovar el access token con el refresh token | `AuthService.refreshToken`, `POST /auth/refresh`; en el proveedor, `IdentityProvider.renewTokens` |
| Autenticación | `logout` | Cerrar la sesión revocando el refresh token | `AuthService.logout`, `POST /auth/logout`; en el proveedor, `IdentityProvider.revokeRefreshToken` |
| Autenticación | `verifyAccessToken` | Comprobar que el access token es de Auth0 y sigue vigente, y sacar su correo y si Auth0 lo ha verificado | `AuthService.verifyAccessToken`, `IdentityProvider.verifyAccessToken` |
| Autenticación | `findSigningKey` | Buscar la clave pública con la que Auth0 firmó un token | `Auth0SigningKeys.findSigningKey` |
| Autenticación | `me` | Decir quién es la cuenta del token y qué persona le corresponde | `AuthService.getAuthenticatedUser`, `GET /auth/me` |
| Autenticación | `afterAuth` | Buscar la persona de un correo autenticado | `afterAuth` de `atempo-sdk` |
| Autenticación | `normalizeEmail` | Recortar los espacios del correo y pasarlo a minúsculas, sin validar el formato | `normalizeEmail` de `atempo-sdk` |
| Autenticación | `findDemoWebProfile` | Buscar el perfil web de una cuenta de la demo | `findDemoWebProfile` de `atempo-sdk` |
| Autenticación | `findWebProfile` | Buscar el perfil web de demo o el que corresponde al rol de una ficha activa | `findWebProfile` de `atempo-sdk` |
| Autenticación | `getNewAccountWebProfile` | Dar el perfil web de quien se da de alta desde la web | `getNewAccountWebProfile` de `atempo-sdk` |
| Organización | `create`, `get`, `patch` | Registrar, leer y cambiar una organización | `createOrganization`, `getOrganization`, `patchOrganization`; `/organizations` |
| Organización | `getOrganizationDashboard` | Dar el Resumen del mes de la organización a quien la administra | `getOrganizationDashboard` de `atempo-sdk`, `GET /organization/dashboard` |
| Persona | `invite`, `get`, `list`, `patch`, `delete` | Invitar, leer, listar, cambiar y borrar personas | `invitePerson`, `getPerson`, `listPeople`, `patchPerson`, `deletePerson`; `/organizations/:organizationId/people` y `/people/:personId` |
| Curso | `create`, `get`, `list`, `modify`, `remove` | Crear, leer, listar, cambiar y borrar cursos | `createCourse`, `getCourse`, `listCourses`, `modifyCourse`, `removeCourse`; `/organizations/:organizationId/courses` |
| Matrícula | `enroll`, `unenroll`, `list` | Apuntar y quitar a una persona de un curso, y listar las personas o el alumnado de un curso | `enrollPersonInCourse`, `unenrollPersonFromCourse`, `listCoursePeople`, `listCourseStudents`; `…/courses/:courseId/people` y `…/courses/:courseId/students` |
| Sesión programada | `getNextScheduledSession` | Dar la próxima clase de los cursos en los que está matriculado un alumno | `getNextScheduledSession` de `atempo-sdk`, `GET /students/me/next-scheduled-session` |

## Errores de dominio

- Cómo se entregan: valor `Result` y `AppError` en la SDK. Nest lanza excepciones en el router y en `api-postgresql`.
- Dónde vive el catálogo: `sdk/src/shared/app-error.ts`. Los códigos de sesión, asistencia y avisos (`AttendanceErrorReason`) y su fábrica (`attendanceError`), en `sdk/src/domain/attendance-errors.ts`.
- `kind` además de `VALIDATION`, `NOT_FOUND` y `CONFLICT`: `CONFIGURATION`, `PERSISTENCE`, `FORBIDDEN` y `AI_UNAVAILABLE`.
- `AppError` lleva un cuarto campo opcional, `reason`: el código estable de la regla que falla. Lo traen los errores de sesión y asistencia y el conflicto de versión de una sesión programada.
- En el router, `api-router/src/contract/map-app-error.ts` traduce `VALIDATION` a 400, `FORBIDDEN` a 403, `CONFLICT` a 409, `NOT_FOUND` a 404, `AI_UNAVAILABLE` a 502 y `CONFIGURATION` o `PERSISTENCE` a 503 `POSTGRES_API_UNAVAILABLE`. En el Resumen de la organización, un `reason` que empieza por `SQLITE_` da 503 `SERVICE_UNAVAILABLE`.
- En las rutas del panel y de avisos, `api-router/src/attendance/map-attendance-error.ts` usa el `reason` como código del contrato y devuelve `ABSENT_WITH_CHECK_IN_TIME` como `VALIDATION_FAILED` del campo `checkedInAt`. Los fallos de configuración o persistencia de SQLite devuelven 503 `SERVICE_UNAVAILABLE`. Los demás errores sin `reason` pasan a `mapAppError`.
- `api-postgresql/src/domain-error.filter.ts` traduce los errores de `data-access/postgres` a 400, 404, 409 o 503. Los blueprints de `api-sqlite` traducen `ConfigurationError` y `PersistenceError` de `data-access/sqlite` a 503. La API operativa traduce los errores de validación, recurso ausente y conflicto a 400, 404 y 409 con el código del paquete. El blueprint de avisos responde 400 a una entrada inválida y 500 `internal_error` a un fallo inesperado.
- El router de justificantes de `api-rustfs` traduce `ValidationError` a 400, `ConflictError` de escritura a 409 y `ConfigurationError` o `PersistenceError` a 503. Una lectura sin objeto devuelve 404. Un fallo inesperado devuelve 500. Los errores de objetos llevan un código público fijo.

## Registro de fallos

`data-access/postgres`, `api-postgresql`, `api-router` y `api-rustfs` registran la causa de un fallo con datos fijos: nunca el objeto del error, su mensaje libre ni datos de conexión (usuario, contraseña, servidor, base, cadena de conexión, endpoint o credenciales de RustFS). En el paquete y en `api-postgresql` el fallo es de la base; en `api-router`, un 503 `POSTGRES_API_UNAVAILABLE` o un 500 `INTERNAL_ERROR`. `api-rustfs` registra los fallos de health y los fallos internos de las rutas de objetos.

Se aplica la primera fila que encaja. Una celda con «—» indica que esa columna no distingue el caso: cae en la fila de abajo que le corresponda.

| Caso | `data-access/postgres`, al romperse una conexión | `api-postgresql`, como causa de un fallo | `api-router`, como causa de un 503 o de un 500 | `api-rustfs`, como causa de un fallo registrado |
| --- | --- | --- | --- | --- |
| La causa es un número: el estado HTTP que guarda la SDK cuando `/health` no responde ok | — | — | `código 503` | — |
| La causa es un error con nombre `TimeoutError` (el tiempo agotado de `AbortSignal.timeout`) | — | — | `tiempo agotado` | — |
| La causa no es un `Error` | No se da: el paquete siempre recibe un `Error` | `desconocida` | `sin código` | `desconocida` |
| El error trae código | `código ECONNRESET` | Tipo y código: `Error ECONNRESET` | `código ECONNRESET` | El nombre del error. Añade el `code` de Node si lo reconoce (por ejemplo, `Error ENOTFOUND`). Si falta `code`, añade el `Code` de S3 si lo reconoce. |
| No trae código y su causa es un error con código (el `TypeError` de `fetch` con `api-postgresql` apagado) | — | — | El código de esa causa: `código ECONNREFUSED` | — |
| No trae código y su mensaje es `Connection terminated unexpectedly` | `cierre inesperado` | `Error cierre inesperado` | `cierre inesperado` | — |
| Cualquier otro caso | `sin código` | Solo el tipo: `Error` | `sin código` | Solo el nombre del error |

`api-router` baja un solo nivel a la causa de la causa y de ella solo lee el código, nunca su mensaje.

El paquete escribe con `console.error` la línea `postgres: se ha roto una conexión (…)`. `api-postgresql` escribe el `id` del error y la causa, con las líneas de la traza sin el mensaje, desde `DomainErrorFilter` en cada 503 que decide y desde `HealthService` cuando la base no responde. La función que describe la causa está en `api-postgresql/src/shared/describe-error.ts`.

`api-router` escribe con el `Logger` de NestJS, y la función que describe la causa está en `api-router/src/contract/describe-failure.ts`.

`api-rustfs` escribe con `console.error` la línea `health: RustFS no responde (…)` para el health. En las rutas de objetos usa `submitJustification` o `retrieveJustification` como prefijo. Registra el `id` del error y la causa, sin la traza. Si el fallo no es un `AtempoError`, escribe solo la causa. Cuando la causa es un `Error`, conserva su nombre si lo reconoce y usa `Error` para los demás nombres. La función que la describe es `describeFailure`, en `api-rustfs/src/shared/describe-error.ts`.

En cada 503 `POSTGRES_API_UNAVAILABLE`, `api-router` escribe el código del `AppError` (`CONFIGURATION` o `PERSISTENCE`), el servicio `api-postgresql` y la causa. En administración lo escribe `mapAppError` (`src/contract/map-app-error.ts`). `AuthService` usa su `Logger` al traducir los fallos de sesión y fichaje en `src/auth/after-auth-result.ts`. En las rutas del panel y de avisos, un 503 `SERVICE_UNAVAILABLE` lo escribe `mapAttendanceError` con el código del `AppError`, `api-sqlite` y su `reason` o `sin código`. En el Resumen de la organización, `OrganizationDashboardService` escribe para su 503 `SERVICE_UNAVAILABLE` el código del `AppError`, `api-sqlite` y el `reason`.

Cuando la identidad tiene el correo verificado y se resuelve su ficha, usan `activateVerifiedPerson` (directorio persistente) o `afterAuth` (demo) estas rutas:

- `POST /auth/login`.
- `POST /auth/register`, que tras el alta en Auth0 abre la sesión con `login`, desde la app y desde la web.
- `GET /auth/me`.
- `POST /auth/refresh`, desde la web con una cuenta fuera de la demo.

`POST /check-ins` verifica la identidad y el ámbito antes de registrar la llegada. Con directorio persistente comprueba la ficha activa, la matrícula y la sesión autorizada, y guarda la marca en SQLite; si falla la comprobación de identidad o del ámbito, no confirma la escritura. La demo autorizada usa sus repositorios separados en memoria.

En un 500 `INTERNAL_ERROR`, `ContractExceptionFilter` escribe el tipo de la excepción y la causa, con las líneas `at …` de la traza. Antes de quedarse con ellas quita el nombre y el mensaje del error, aunque el mensaje ocupe varias líneas; si no encuentra el mensaje en la traza, no escribe líneas de traza. Si lo lanzado no es un `Error`, escribe solo `sin código`, sin su contenido ni traza: la fila del número vale solo para la causa de un `AppError`.

Los 400, 404 y 409 que vienen de la SDK no dejan línea.

`api-sqlite` escribe en cada 503 del health y de las rutas de sesiones del panel una línea `ERROR` con el logger de Flask: un texto fijo y `código <id>`, con el `id` del error de `data-access/sqlite` (por ejemplo `código sqlite.SQLITE_DATABASE_URL.missing_env`). No escribe el mensaje del error, su causa ni la URL de la base. La escriben `log_unavailable` en `api-sqlite/api_sqlite/health.py` y `database_unavailable` en `api-sqlite/api_sqlite/teacher_sessions.py`. En la API operativa, Flask registra el código estable del fallo y responde con un 503 genérico. En las rutas de avisos, `api-sqlite/api_sqlite/student_notices.py` escribe en cada 503 de la base un texto fijo y `código <id>`, y en un fallo inesperado, `código internal_error`. El filtro de Werkzeug registra la colección y el estado de respuesta y omite identificadores y parámetros de la petición operativa.

En el cierre de sesión de escritorio, cada diagnóstico pasa a `console.error` el código fijo de su caso como único argumento.

| Caso | Proceso | Código |
| --- | --- | --- |
| `POST /auth/logout` devuelve una respuesta con `response.ok` en `false` | Principal | `AUTH_LOGOUT_HTTP_ERROR` |
| La llamada a `fetch` de `POST /auth/logout` falla, también por tiempo agotado | Principal | `AUTH_LOGOUT_NETWORK_ERROR` |
| El puente de Electron rechaza la llamada a `auth.logout()` o lanza una excepción síncrona | Renderer | `AUTH_LOGOUT_BRIDGE_ERROR` |

## Verificación de fronteras

`sdk/`, `api-router/`, `api-postgresql/` y `api-rustfs/` usan dependency-cruiser con versión fija. `api-sqlite/` usa Import Linter con versión fija. [REVIEW_CHECKLIST.md](REVIEW_CHECKLIST.md) recoge los controles disponibles por proyecto.

### `sdk/`

- **Herramienta** dependency-cruiser `18.7.2`, con reglas en `sdk/.dependency-cruiser.cjs`.
- **Comando** `docker compose run --rm sdk pnpm exec depcruise --config .dependency-cruiser.cjs src`.
- **Contrato** Dentro de `src/`, cada capa puede importar sus propios módulos. Aplicación e infraestructura pueden importar dominio y shared. Dominio puede importar shared. Shared solo importa sus propios módulos. La composición conecta las capas y `src/index.ts` reexporta la API pública.
- **Alcance** Se comprueban los ciclos y los imports de producción, incluidos los de tipo. Los `*.spec.ts` quedan fuera del grafo.

### `api-router/`

- Herramienta: dependency-cruiser
- Comando: `docker compose run --rm api-router pnpm exec depcruise --config .dependency-cruiser.cjs src`
- Contrato: no hay ciclos; `src/` no importa `api-postgresql`, `api-sqlite`, `api-rustfs`, `data-access` ni `pg`; fuera de `src/shared/atempo-sdk.module.ts`, `src/contract/map-app-error.ts` y `src/mock-api/sample-data.ts`, que reexporta `codeForPeriod` y `codePeriodOf` para la prueba e2e del mock, `atempo-sdk` solo se importa como tipo; los services no importan controllers ni filtros; `contract/` y `shared/` no importan controllers ni services; solo `src/app.module.ts` importa `src/mock-api/`; fuera de `src/auth/auth.module.ts` y de las propias piezas `src/auth/auth0-*`, nada importa `src/auth/auth0-*`; y esas piezas no importan controllers, services ni DTOs. La configuración cuenta los imports de tipos, usa `tsconfig.json` y no sigue `node_modules`.
- `src/attendance/` monta los endpoints del contrato v1 de Hoy, las rutas de asistencia del alumno y las de avisos. El servicio restringe al modo demo las operaciones que leen o materializan la lista de ejemplo. `src/mock-api/` aporta esa lista con `API_MOCK=true` fuera de producción. Solo `src/app.module.ts` importa el módulo de ejemplo.

### `api-postgresql/`

- Herramienta: dependency-cruiser
- Comando: `docker compose run --rm api-postgresql pnpm exec depcruise --config .dependency-cruiser.cjs src`
- Contrato: no importa `atempo-sdk` ni `api-router`; `src/` no importa `pg`; solo `src/postgres/` importa `@atempo/data-access-postgres`; solo los `*.module.ts` importan `src/postgres/`; `postgres/` no importa controllers, DTOs, filtros ni services; services y contratos no importan la presentación; `shared/` no importa capas; no hay ciclos.

### `api-rustfs/`

- **Herramienta** dependency-cruiser `18.7.2`.
- **Comando** `docker compose run --rm --no-deps api-rustfs pnpm exec depcruise --config .dependency-cruiser.cjs src`
- **Contrato** `src/create-app.ts` es el único módulo que puede importar `@atempo/data-access-rustfs`. `src/health/` recibe `StorageCheck` y `src/justifications/` recibe `JustificationStorage`. `src/health/`, `src/justifications/` y `src/openapi/` tienen prohibido importar `src/create-app.ts` y `src/main.ts`. `src/` tiene prohibido importar `@aws-sdk/client-s3` y `minio`. Dentro de `src/`, `shared/` solo depende de sus propios módulos. El control incluye ciclos e imports de tipos.

### `api-sqlite/`

- **Herramienta** Import Linter `2.17`, instalado con el extra `dev`.
- **Comando** `docker compose run --rm --no-deps api-sqlite .venv/bin/lint-imports --no-cache`
- **Contratos** Import Linter detecta ciclos entre módulos hermanos de `api_sqlite`. El contrato de imports prohíbe que la API importe `sqlite3`, `sqlalchemy` y `data_access_sqlite`. El grafo incluye `api_sqlite` y `data_access_sqlite` como raíces y distingue el módulo público de cada submódulo del paquete de datos. Los imports permitidos son de `api_sqlite.health`, `api_sqlite.teacher_sessions`, `api_sqlite.operational_sessions` y `api_sqlite.student_notices` a la raíz pública `data_access_sqlite`, de `api_sqlite.teacher_sessions` al módulo público `data_access_sqlite.teacher_sessions` y de `api_sqlite.student_notices` a `data_access_sqlite.student_notices` (R-PRE-04).

`Code: check` ejecuta los controles del SDK, RustFS y SQLite según los archivos que cambian en las pull requests a `staging` que están listas para revisión (R-EST-06). Los comandos locales de RustFS y SQLite se ejecutan sin iniciar sus almacenes.

## Excepciones y decisiones

| Fecha | Regla | Decisión | Motivo |
| --- | --- | --- | --- |
| 2026-11-27 | R-GEN-01 | `api-router` y `api-postgresql` no tienen carpeta de dominio | La constitución deja las reglas de negocio en la SDK |
| 2026-11-27 | R-GEN-05 | Escritorio y web conservan el mapa ya escrito en este documento | Proceso principal, preload, renderer y el portal no siguen las cuatro carpetas de `sdk/` |
| 2026-12-04 | R-ERR-01, R-INF-03 | Las piezas `auth0-*`, `auth.service.ts`, `web-session.service.ts` y `after-auth-result.ts` de `api-router` lanzan excepciones de NestJS con los códigos del contrato (`AUTH_PROVIDER_UNAVAILABLE`, `INVALID_TOKEN`…), no errores del catálogo de dominio | Es la forma de entregar errores que el router declara en «Errores de dominio», y Auth0 no forma parte del dominio de la SDK |
| 2026-12-04 | R-GEN-06 | `WebSessionService` llama a `AuthService`, dos unidades de la aplicación; en la infraestructura, `Auth0IdentityProvider` llama a `Auth0TokenVerifier` y este a `Auth0SigningKeys` | La sesión web se construye sobre los casos de uso de autenticación; la verificación del token y la caché de claves son piezas separadas del cliente de Auth0 para que cada fichero haga una cosa |
| 2026-12-04 | R-FLU-02 | `auth.service.ts` devuelve los DTOs de respuesta de `/auth` y usa `toPersonJson` de `person/person-response.dto.ts`; `web-session.service.ts` devuelve `WebSessionDto`; `after-auth-result.ts` importa `describeUnavailable` de `contract/describe-failure.ts` para su línea de log | `AuthService` conserva sus métodos públicos y sus firmas, que devuelven esos DTOs |
| 2026-12-11 | R-PRE-04 | Los blueprints de health, del panel, de la API operativa y de avisos de `api-sqlite` usan las interfaces públicas de `data-access/sqlite` | Import Linter admite esos imports para validar peticiones y traducir errores en la presentación, con el SQL y el driver en el paquete de datos |
