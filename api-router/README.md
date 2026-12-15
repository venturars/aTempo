# api-router

Servicio REST con NestJS y TypeScript. Recibe las peticiones de los frontends (Electron y web) y las adapta. Auth0 (`register`, `login`, `refresh`, `logout`, `me`) vive en `src/auth/`. `AuthService` orquesta los casos de uso y habla con Auth0 a través del puerto `IdentityProvider`. Lo implementan las piezas `auth0-*`: el cliente de Auth0, la configuración, la verificación del access token y la caché de las claves de firma, que guarda el JWKS 5 minutos. La capa de cada pieza está en el [mapa de capas](../docs/ARCHITECTURE.md#mapa-de-capas). Tras login, register o `me` correctos, el router llama a `afterAuth({ email })` de [`sdk/`](../sdk/) (`atempo-sdk`, `file:../sdk`). El router traduce HTTP y delega las reglas de negocio en la SDK: las de la sesión web (el perfil web y la normalización del correo) y las de la pestaña Hoy en `src/attendance/` (abrir y cerrar sesiones, código del QR, correcciones y llegadas), descritas más abajo.

## Administración HTTP

Los módulos `organization/`, `person/` y `course/` delegan en `atempo-sdk`. La SDK lee el directorio desde `api-postgresql` y confirma sus escrituras con control de revisión. PostgreSQL conserva la organización, las personas, los cursos, las asignaciones y las sesiones programadas entre reinicios del router.

- **Directorio.** `POST /organizations`, `GET` y `PATCH /organizations/:organizationId`, `POST` y `GET /organizations/:organizationId/people`, `GET`, `PATCH` y `DELETE /people/:personId`. Cambiar el correo normalizado de la persona administradora devuelve 403 `FORBIDDEN`. Retirar el rol de alumno con matrículas de planificación activas devuelve 400 `VALIDATION`. Borrar al alumno quita sus matrículas de planificación en su organización y avanza la versión de los cursos afectados en la misma escritura.
- **Cursos.** `POST` y `GET /organizations/:organizationId/courses`, `GET`, `PATCH` y `DELETE /organizations/:organizationId/courses/:courseId`. Con `?view=planning`, `POST` recibe `name`, `student_ids` y una asignación docente en `teacher_id` o en la lista no vacía `teacher_ids`. Si llegan ambos campos, `teacher_id` debe coincidir con el primer elemento de `teacher_ids`. Las respuestas mantienen `teacher_id` para el primer docente y devuelven `teacher_ids` si hay varios. Un curso histórico con `teacher_id` conserva esa asignación. `PATCH` requiere la `version` entera positiva de la ficha leída. Sus campos `name`, `teacher_id`, `teacher_ids` y `student_ids` son opcionales. Un campo omitido conserva su valor. Si se envía la asignación docente o `student_ids`, se sustituye la selección correspondiente. `student_ids: []` retira todas las matrículas de planificación. Las lecturas, el alta y la edición devuelven `id`, `organization_id` y `version` junto con los datos del curso. Un curso nuevo empieza en versión 1. La edición confirmada avanza su versión y una versión obsoleta devuelve 409. Vuelve a leer el curso antes de editarlo de nuevo. La API confirma el curso y sus asignaciones juntos. Las rutas sin el parámetro usan el contrato operativo.
- **Reintento de un alta de planificación.** `POST` admite `Idempotency-Key` con un UUID. Mientras el resultado sea incierto, repite el mismo contenido con la misma clave. El recibo se guarda junto con el curso, se identifica por organización, identidad y clave y se comprueba antes de validar las asignaciones. Si existe el recibo, repetir la solicitud devuelve 201 con el estado vigente del curso original. Un rechazo 400 `VALIDATION` de la propuesta permite corregir los datos y presentar un alta con una clave nueva. Reutilizar la clave con contenido distinto o tras borrar el curso devuelve 409.
- **Matrículas de cursos operativos:** `GET .../courses/:courseId/students` lista los alumnos. `POST` y `GET .../courses/:courseId/people` matriculan y consultan personas. `DELETE .../courses/:courseId/people/:personId` quita una matrícula y devuelve 204.
- **Sesiones programadas.** `GET` y `POST /organizations/:organizationId/courses/:courseId/sessions`, `PATCH` y `DELETE` en la misma ruta con `/:sessionId`. El alta recibe `{date,starts_at,ends_at,room}`, con la fecha `YYYY-MM-DD` y las horas locales `HH:mm`. `PATCH` recibe esos campos y la `version` entera, positiva y segura de la ficha leída. Una versión ausente o inválida devuelve 400. La edición confirmada incrementa la versión en la misma escritura. Una versión obsoleta devuelve 409 `SCHEDULED_SESSION_VERSION_CONFLICT` y conserva la sesión vigente. Consulta la ficha de nuevo antes de editar. Las respuestas de sesión incluyen `id`, `organization_id`, `course_id` y `version`. Las altas individuales y por lotes empiezan en versión 1. Las sesiones históricas sin versión se leen como versión 1. `POST .../sessions/batch` usa `dates` en lugar de `date` y recibe hasta 366 candidatas. Confirma juntas las nuevas ocurrencias, omite duplicados y devuelve `{sessions,candidate_count,skipped_count}`.

El router verifica el JWT de Auth0 y exige una persona administradora activa en la organización consultada para las operaciones de gestión. El alta inicial acepta una identidad de Auth0 que registre su propio correo. El cliente usa `Authorization: Bearer` o la cookie web `atempo_access`. Para la cookie, el origen debe coincidir con `ATEMPO_WEB_ORIGIN`. Una lectura `GET` también admite que falte el origen. Un origen distinto devuelve 403 `WEB_ORIGIN_NOT_ALLOWED`. La falta de autorización devuelve 401 o 403 según la causa. Si falla la consulta de autenticación al directorio, devuelve HTTP 503 con `statusCode: 503`, `error: "Service Unavailable"`, `message: "El directorio no está disponible en este momento."` y `code: "POSTGRES_API_UNAVAILABLE"`. Los fallos de persistencia del directorio también devuelven 503 `POSTGRES_API_UNAVAILABLE`. Si se agotan los reintentos ante un conflicto de revisión, devuelve 409.

## Próxima clase del alumno

`GET /students/me/next-scheduled-session?time_zone=Europe%2FMadrid` exige `Authorization: Bearer <accessToken>` de Auth0. Antes de consultar la SDK, el router exige que el token firmado contenga `email_verified` con el valor booleano `true`. La SDK usa el correo normalizado de ese token para identificar al alumno, leer sus matrículas y consultar el calendario de planificación persistido en PostgreSQL. `time_zone` es el único parámetro admitido y debe contener una zona horaria IANA. El router usa esa zona para convertir el instante de recepción al día y minuto civiles del cliente. La SDK elige el primer inicio posterior a ese minuto.

La respuesta `200` lleva `Cache-Control: no-store` y devuelve `{ "session": { "date": "2026-12-15", "starts_at": "09:00", "course_name": "Matemáticas" } }`. `date` usa `YYYY-MM-DD` y `starts_at` usa `HH:mm`. Si el alumno carece de matrícula o de sesiones futuras, devuelve `{ "session": null }`.

| Estado | Código | Causa |
| --- | --- | --- |
| `400` | `VALIDATION_FAILED` | Zona ausente, inválida o repetida, o un parámetro adicional. |
| `401` | `INVALID_TOKEN` | Bearer ausente, inválido o caducado. |
| `403` | `FORBIDDEN` | `email_verified` ausente o distinto del booleano `true`, o identidad sin perfil de alumno en el directorio. |
| `503` | `AUTH_PROVIDER_UNAVAILABLE` | Auth0 falla o falta su configuración. |
| `503` | `POSTGRES_API_UNAVAILABLE` | Falla la lectura del directorio o falta su configuración. |

## Sesión y autenticación

Expone `GET /health`, `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout` y `GET /auth/me`. Electron y web usan los mismos paths. Electron intercambia tokens en JSON; la web, con origen `ATEMPO_WEB_ORIGIN`, guarda access y refresh en cookies HttpOnly. `POST /auth/register` desde la web es el alta de una organización: fija las cookies del alta y devuelve `profile: admin` y `person: null` en la respuesta de registro. `POST /organizations` crea la organización y su persona administradora. `GET /auth/me` con Bearer devuelve `{ "email", "person" }`; con cookie de access, `{ "email", "profile", "person" }`, con el perfil derivado del JWT verificado (no de `atempo_identity`) que decide `findWebProfile` de la SDK: el de la demo para sus dos correos y, fuera de ella, `admin` si la persona es `organization_admin`. `person` es la persona de la SDK con ese correo, con la forma de `GET /people/:personId`, o `null`. `afterAuth` usa el claim `email`; si no hay persona, el resultado es ok y no crea. `CONFIGURATION` o `PERSISTENCE` → 503 `POSTGRES_API_UNAVAILABLE`. `VALIDATION` → 400, no 503. Logout no llama a la SDK, y `afterAuth` solo se llama después de un login o una verificación del token correctos; refresh solo la llama con una cuenta fuera de la demo, para saber su perfil. Una petición puede acabar en error de Auth0 con la SDK ya llamada: el login web llama a `afterAuth` y después comprueba el token, y si en ese paso Auth0 no entrega sus claves de firma, responde 503 `AUTH_PROVIDER_UNAVAILABLE`.

`POST /auth/check-in-session` comprueba la sesión web del alumno para abrir un QR. Exige el origen exacto `ATEMPO_WEB_ORIGIN` y la cookie `atempo_access`. Verifica el JWT de Auth0, el correo, el health de PostgreSQL y el perfil web de alumno definido en la SDK. La comprobación puede completarse aunque falle la consulta del directorio. Devuelve 200 con `{ email, profile: "student", person: null }`, con el correo normalizado y `Cache-Control: no-store`. Una cookie ausente o inválida devuelve 401. Un origen indebido o un perfil distinto devuelve 403 `WEB_ORIGIN_NOT_ALLOWED` o `CHECK_IN_STUDENT_REQUIRED`, respectivamente. Si el health de PostgreSQL falla, devuelve 503 `POSTGRES_API_UNAVAILABLE`.

## Registro de fallos

Cada 503 `POSTGRES_API_UNAVAILABLE` deja una línea de error con el código del `AppError` (`CONFIGURATION` o `PERSISTENCE`), el servicio `api-postgresql` y la causa, con el formato común más un texto fijo propio: `tiempo agotado`, cuando la causa es el tiempo agotado de una petición. Un 500 `INTERNAL_ERROR` deja el tipo de la excepción y la causa con ese mismo formato, más las líneas de la traza sin el mensaje; si lo lanzado no es un `Error`, solo `sin código`. El registro no lleva el objeto del error, mensajes libres, datos de conexión ni datos de la petición. La tabla de causas y los puntos que escriben la línea están en [«Registro de fallos»](../docs/ARCHITECTURE.md#registro-de-fallos).

## Rutas de asistencia (contrato API v1)

El router sirve siempre los ocho endpoints del contrato API v1 que usa la pestaña Hoy del panel del profesor, con la SDK persistente:

- `GET /sessions?date=YYYY-MM-DD`
- `GET /sessions/:sessionId`
- `GET /sessions/:sessionId/attendances`
- `POST /sessions/:sessionId/open`
- `POST /sessions/:sessionId/close`
- `GET /sessions/:sessionId/check-in-code`
- `PUT /sessions/:sessionId/attendances/:studentId`
- `GET /courses/:courseId/students`

Está en `src/attendance/`. Las reglas las decide la SDK, con las funciones que expone `createSdk()`: abrir solo una sesión programada y del día, cerrar solo una abierta y pasar sus pendientes a ausentes, generar y validar el código del QR, registrar la llegada y corregir la asistencia. `AttendanceService` delega las lecturas y escrituras en `createSdk().teacherSessions` y toma el roster de `createSdk().listRosterStudents()`, el alumnado del directorio. Con `API_MOCK=true` fuera de producción, `src/mock-api/` (`MockApiModule`) sustituye ese roster por la lista de ejemplo. La SDK guarda en `api-sqlite` la sesión, su hora de apertura y los registros de asistencia vigentes, incluidos los datos de la última corrección. El router conserva la validación, HTTP y autenticación, y usa `src/attendance/map-attendance-error.ts` para traducir los errores de la SDK. Si la persistencia no está disponible, responde `503 SERVICE_UNAVAILABLE`.

El motivo de una corrección es opcional: sin él, o vacío, el registro guarda `reason: null`. En una corrección a `present` o `late`, no enviar `checkedInAt` conserva la hora del registro y enviar `checkedInAt: null` la deja vacía. Una corrección a `absent` no admite `checkedInAt`, ni siquiera `null`: responde `400 VALIDATION_FAILED`.

Con `API_MOCK=true` hay una clase de AI Engineering cada día (09:00–18:00, `+01:00`, margen de 10 minutos) con 16 alumnos, incluidos los 15 de la clase y Ada López (`ada.lopez@clase.test`), la alumna de demo de la web. Sin el mock, la clase de hoy sigue la misma plantilla y el roster sale del directorio. El volumen `api-sqlite-data` conserva el estado entre reinicios del router.

Los ocho endpoints pasan por `BearerGuard` (`src/shared/bearer.guard.ts`). El guard comprueba que llegue `Authorization: Bearer` con un token no vacío o la cookie `atempo_access` enviada desde `ATEMPO_WEB_ORIGIN`. Un `GET` también admite que falte el origen. Si faltan el token y la cookie, responde `401 UNAUTHENTICATED`. Con la cookie desde otro origen, responde `403 WEB_ORIGIN_NOT_ALLOWED`. Las rutas de administración usan el mismo guard y aplican las comprobaciones adicionales de [Administración HTTP](#administración-http).

`POST /check-ins` registra la llegada del alumno con `{ "code" }`, las 6 cifras del QR. Acepta el Bearer de Electron o la cookie `atempo_access` de la web, esta solo desde `ATEMPO_WEB_ORIGIN`. La web añade el campo opcional `expected_email` con el correo verificado al iniciar el fichaje. Con ese campo, el router exige la cookie desde el origen web y comprueba el perfil antes de comparar el correo. Una cuenta autenticada con perfil de administrador u otro perfil distinto de alumno recibe 403 `CHECK_IN_STUDENT_REQUIRED`. Si la cuenta tiene perfil de alumno y `expected_email` difiere del correo autenticado, devuelve 409 `CHECK_IN_SESSION_CHANGED` antes de consultar la lista.

El router verifica el JWT de Auth0 y la SDK comprueba el correo y la salud de PostgreSQL. El fichaje usa el correo verificado para identificar al alumno en la lista abierta de la clase. Puede confirmar la llegada en SQLite aunque el directorio de administración esté indisponible. Un fallo del health de PostgreSQL devuelve 503 `POSTGRES_API_UNAVAILABLE`. Un fallo de configuración o persistencia del panel devuelve 503 `SERVICE_UNAVAILABLE`.

El código sale de la SDK (`sdk/src/domain/check-in-code.ts`) y cambia cada 30 segundos con la misma regla que la web del alumno (`web/src/student/classCode.ts`). Vale el del periodo actual y el anterior. La ruta devuelve `201` para una llegada nueva. La marca como presente hasta el inicio más `lateMinutes`, ese instante incluido, y como tarde después. Devuelve `200` si ya estaba registrada, `400 CHECK_IN_CODE_EXPIRED` si el código caducó, `400 CHECK_IN_CODE_INVALID` si falta la lista abierta o el código es incorrecto, y `404 STUDENT_NOT_ENROLLED` si el correo falta en la lista.

Para recuperar la confirmación de un intento, la web envía también `attempt_id` (UUID v4) en `POST /check-ins`. Este campo exige `expected_email`. Solo una llegada nueva genera un recibo, que queda asociado al intento, al alumno autenticado y a la sesión de clase en la que fichó.

En los fichajes con cookie se admite también `X-Atempo-Expected-Student` con el correo esperado, normalizado y codificado con `encodeURIComponent`. Si el correo de la cabecera difiere del correo verificado, el router devuelve `409 WEB_SESSION_CHANGED`. Los fichajes web con correo esperado devuelven en `200` o `201` dos cabeceras canónicas. `X-Atempo-CheckIn-Session` contiene el identificador de la clase codificado con `encodeURIComponent` y `X-Atempo-CheckIn-Date` contiene la fecha de inicio programada, en formato `YYYY-MM-DD`. El cuerpo conserva el mismo formato de la marca.

En todas las variantes de `POST /check-ins`, el registro que recibe el alumno lleva `reason: null`. El campo `updatedBy` muestra el identificador del propio alumno si él hizo la última actualización y vale `null` en los demás casos. En la lista del profesor se conservan el autor y el motivo de la corrección.

`POST /check-ins/receipt` es una consulta de solo lectura. Recibe `expected_email` y `attempt_id`. El campo opcional `session_id` limita la consulta a esa clase. Exige la cookie de alumno desde `ATEMPO_WEB_ORIGIN` y el mismo cotejo del correo que el fichaje web. Una cookie ausente o inválida recibe `401`, un origen o perfil indebido recibe `403` y un correo distinto al autenticado recibe `409 CHECK_IN_SESSION_CHANGED`.

El recibo se puede consultar aunque haya caducado el QR o se haya cerrado la lista. La respuesta `200` lleva `Cache-Control: no-store` y devuelve solo `status` (`present` o `late`), `checkedInAt` y `updatedAt`, tal como quedaron al registrar la llegada. También incluye las dos cabeceras canónicas de la sesión de clase. Una corrección posterior conserva el recibo original. Un intento inexistente, de otro alumno o de otra clase al indicar `session_id` recibe el mismo `404 CHECK_IN_RECEIPT_NOT_FOUND`. Un fallo de persistencia devuelve `503 SERVICE_UNAVAILABLE`.

`GET /students/me/attendances` devuelve la marca vigente del alumno por sesión desde la misma persistencia que usa Hoy. El router elige al alumno por el correo del token verificado, con independencia de los parámetros de consulta. Acepta `Authorization: Bearer` con prioridad sobre `atempo_access`. Con cookie admite el `ATEMPO_WEB_ORIGIN` configurado o una petición sin `Origin`. Otro origen recibe `403 WEB_ORIGIN_NOT_ALLOWED`. Una sesión ausente o inválida recibe `401`. La respuesta lleva `Cache-Control: no-store`. En un `200` autenticado por cookie, el router añade `X-Atempo-Student-Email` con el correo verificado de esa consulta, normalizado y codificado con `encodeURIComponent`. La web usa la cabecera para vincular la respuesta con el perfil activo.

Un `200` devuelve el mismo array con cookie o Bearer. Cada objeto contiene `sessionId` (`string`), `date` (`YYYY-MM-DD` de la clase guardada), `checkedInAt` (`string` o `null`) y `status` (`present`, `late` o `absent`). La web y Electron aceptan un separador `T` o un espacio entre la fecha y la hora en `checkedInAt`. El historial omite las marcas pendientes y ordena por el instante de inicio descendente, con desempate por `sessionId`. Un alumno matriculado sin marcas recibe `200` con `[]`. Un correo sin matrícula recibe `404 STUDENT_NOT_ENROLLED` y un fallo de persistencia recibe `503 SERVICE_UNAVAILABLE`.

Los errores siguen la sección «Errores» del contrato: `statusCode`, `error`, `code`, `message` y, en validación, `details`. Lo hacen `src/contract/` y el `exceptionFactory` del `ValidationPipe`, que valen también para los endpoints reales.

Compose arranca el router y solo lo publica en `127.0.0.1`. Los ocho endpoints de la lista, `POST /check-ins`, `POST /check-ins/receipt` y `GET /students/me/attendances` están siempre montados por `AttendanceModule` con el roster del directorio persistente. Con `API_MOCK=true` (fuera de producción) además sirve el roster de ejemplo. Sin esa variable, el router sirve `/health`, `/auth`, `/docs`, las rutas de organización, personas y cursos y la [consulta de próxima clase](#próxima-clase-del-alumno).

## Arranque

Desde `api-router/`:

```sh
pnpm install
pnpm dev
```

Por defecto escucha en el puerto `3000`. Puedes usar la variable `PORT`. Si activas `API_MOCK=true` fuera de Compose, configura `API_SQLITE_URL` con la URL del servicio de persistencia, por ejemplo `http://127.0.0.1:3002`.

Para repetir la prueba de reinicio con SQLite en disco, arranca una instancia desechable de `api-sqlite` y pasa su URL al proceso de Jest en `ATEMPO_TEST_SQLITE_URL`. Ejecuta `pnpm test --runInBand teacher-session-persistence`.

## Tendencias con Groq

`POST /trends` usa `GROQ_API_KEY` para detectar tendencias de asistencia y responde `502 AI_UNAVAILABLE` si falta la clave. Cuando `GROQ_MODEL` está vacío, el router usa el modelo de `src/config/groq.config.ts`. Las variables de Groq figuran en [`.env.example`](.env.example). La clave solo vive en el servidor.

## Auth0

Configura `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET` y `AUTH0_AUDIENCE` en el `.env` local de la raíz antes de iniciar Compose. `AUTH0_DOMAIN` es el dominio HTTPS del tenant y `AUTH0_AUDIENCE` es el API Identifier configurado en Auth0. Compose solo pasa estas variables al servicio `api-router`; el secreto no entra en los frontends ni se versiona. La aplicación Auth0 debe tener Password Grant y acceso a la conexión de usuarios. En la web, las cuentas de la demo `profesor@atempo.test` y `ada.lopez@clase.test` entran con el perfil de demo; fuera de la demo, el login web admite el perfil `admin` de quien es `organization_admin`. Esas reglas y la lista de correos de la demo viven en la SDK (`sdk/src/domain/web-profile.ts`).

`POST /auth/login` recibe `{ "email": "...", "password": "..." }`. Sin origen web responde `{ "accessToken": "...", "expiresIn": 3600, "refreshToken": "..." }` cuando Auth0 incluye duración y refresh. Con origen `ATEMPO_WEB_ORIGIN` (por defecto `http://localhost:5191`) responde `{ "email", "profile", "person" }`, fija cookies HttpOnly `atempo_access`, `atempo_refresh` y `atempo_identity` (`SameSite=Lax`, `Path=/`, `Secure` en HTTPS, sin `Max-Age`) y no incluye tokens en el JSON. Con origen web, solo admite las dos cuentas de la demo y a quien es `organization_admin`; cualquier otra cuenta recibe `401` `INVALID_CREDENTIALS`. Credenciales rechazadas o un origen distinto del configurado cuando se envía `Origin` devuelven `401` o `403`. `POST /auth/register` recibe el mismo cuerpo y responde `201`: sin origen web, con `{ "userId", "token", "refreshToken" }`; con origen web, con `{ "email", "profile", "person" }` y las mismas cookies; un correo duplicado es `409` `USER_EXISTS`. `POST /auth/refresh` con `{ "refreshToken" }` responde `{ "token", "refreshToken" }`; con origen web lee la cookie, llama a Auth0 y reescribe las cookies sin devolver tokens. `POST /auth/logout` con cuerpo revoca el refresh; con origen web revoca el de la cookie y la borra. `GET /auth/me` con `Authorization: Bearer` devuelve `{ "email", "person" }`; con cookie de access valida el JWT y responde `{ "email", "profile", "person" }` según el correo del token. `atempo_identity` es informativa en login y refresh; el servidor no la usa para autorizar. Auth0 debe incluir `email` en el access token; si no, `/auth/me` responde `401` `INVALID_TOKEN`. Para la [consulta de próxima clase](#próxima-clase-del-alumno), el access token también debe incluir `email_verified` con el valor booleano `true`; si no, esa ruta responde `403` `FORBIDDEN`. `/health` y `/docs` son públicos. Las funciones de cookie están en `src/shared/cookies.ts`.

Con una cookie de acceso verificada para una cuenta sin persona ni perfil demo, `GET /auth/me` responde `401 WEB_PROFILE_UNAVAILABLE` y deja intactas las cookies. Esto permite corregir y reenviar el alta mientras el acceso provisional siga vigente. La web vuelve a comprobar el perfil cuando `POST /organizations` crea la persona administradora. Las credenciales caducadas o inválidas siguen el flujo habitual de renovación.

Durante el desarrollo, Vite envía `/api/*` al router y quita el prefijo `/api`. El destino por defecto es `http://localhost:3000` y se configura con `ATEMPO_API_ROUTER_PORT`.

### Dar de alta una organización con una cuenta existente

Envía a `POST /auth/login` el correo y la contraseña de esa cuenta sin cabecera `Origin` para recibir el `accessToken` en JSON. Usa ese token en la petición de alta. El campo `email` debe coincidir con el correo verificado en Auth0. Este ejemplo usa datos ficticios para la cuenta demo.

```sh
curl -X POST http://localhost:3000/organizations \
  -H 'Authorization: Bearer <access-token-de-la-cuenta>' \
  -H 'Content-Type: application/json' \
  -d '{"name":"Neoland","tax_id":"B87654321","first_name":"Ventura","last_name":"Rodríguez","identification_document":"50123456K","email":"profesor@atempo.test"}'
```

## Docker Compose

Desde la raíz, `pnpm run atempo --router-only` prepara la SDK y arranca el router, `api-postgresql` con su base y `api-sqlite` en el proyecto Compose `atempo`. El router usa la configuración de Auth0 del `.env` local y escucha en <http://localhost:3000>. Usa `--port` para cambiar el puerto.

Para arrancar con Compose directamente, configura `ATEMPO_ADMIN_STATE_TOKEN` en el `.env` local. El router y `api-postgresql` reciben la misma credencial de servicio. Compose monta `./api-router` y `./sdk` en el contenedor del router, donde se instala la SDK mediante `file:../sdk`. Pasa `API_POSTGRESQL_URL=http://api-postgresql:3001` y `API_SQLITE_URL=http://api-sqlite:3002`. Compose inicia `api-sqlite` como dependencia del router. También pasa `GROQ_API_KEY` y `GROQ_MODEL` sin montar el `.env` de la raíz.

En el Compose de producción (`docker-compose.production.yml`) el router fija `ATEMPO_PERSISTENCE=production`. Con esa variable, el arranque falla si falta `API_POSTGRESQL_URL`, `ATEMPO_ADMIN_STATE_TOKEN`, `API_SQLITE_URL` o `ATEMPO_WEB_ORIGIN`, y nombra la clave que falta sin mostrar su valor. `ATEMPO_WEB_ORIGIN` debe empezar por `https://` (es el origen de la web en el Worker, por ejemplo `https://atempo-web.<cuenta>.workers.dev`): CORS con credenciales, el guard de las cookies y el fichaje lo comparan con el `Origin` que llega. Un valor sin `https://` también impide el arranque. Las rutas de asistencia (`/sessions`, `/check-ins`, `/students/me/attendances`, `/courses/:id/students`) se montan siempre y leen la SDK persistente; el roster sale del directorio de Neon. Solo el mock del panel (`src/mock-api/`) depende de los datos de ejemplo, y no se monta en producción aunque `API_MOCK` esté activo. Las claves de producción están en [la raíz](../README.md#despliegue-de-producción).

Desde la raíz, instala y arranca el router con la API PostgreSQL. `setup` compila la SDK y prepara el entorno virtual de `api-sqlite`. La instalación con `--force` actualiza la copia de la SDK que usa el router si su volumen ya existía.

```sh
docker compose run --rm setup
docker compose run --rm --no-deps api-router pnpm install --frozen-lockfile --force
docker compose up api-router api-postgresql
```

El router queda en <http://localhost:3000>. `GET /health` debe devolver `{ "status": "ok" }` y la documentación interactiva está en <http://localhost:3000/docs>. Para pararlo, `Ctrl+C` o `docker compose stop api-router`.

Si ejecutas el router fuera de Compose, configura `API_POSTGRESQL_URL` con la dirección de la API PostgreSQL y usa el mismo token en ambos servicios. Si activas `API_MOCK=true`, configura también `API_SQLITE_URL`. Después de la instalación, `docker compose up api-router api-postgresql api-sqlite api-rustfs` arranca las cuatro APIs. Los almacenes PostgreSQL y RustFS arrancan como dependencias de sus servicios. Los datos de cada almacén persisten en su propio volumen.

Las pruebas y comprobaciones se ejecutan con el volumen Linux del paquete:

```sh
docker compose run --rm api-router pnpm typecheck
docker compose run --rm api-router pnpm lint
docker compose run --rm api-router pnpm test
docker compose run --rm api-router pnpm test:ci
docker compose run --rm api-router pnpm build
```

El router usa la copia de la SDK instalada en su volumen. Si la SDK ha cambiado, reconstrúyela antes de comprobar el router:

```sh
docker compose run --rm sdk pnpm build
docker compose run --rm api-router pnpm install --frozen-lockfile --force
```

El script `test:ci` ejecuta la misma suite e2e sin servicios externos para que `code-check.yml` la lance en cada pull request.

La comprobación de fronteras se ejecuta con `docker compose run --rm api-router pnpm exec depcruise --config .dependency-cruiser.cjs src`. Las reglas evitan ciclos, acceso a persistencia, dependencias de presentación desde services/shared/contract y cualquier import de `src/mock-api/` salvo desde `src/app.module.ts`. `atempo-sdk` solo se importa como valor en `src/shared/atempo-sdk.module.ts`, `src/contract/map-app-error.ts` y `src/mock-api/sample-data.ts`, que reexporta `codeForPeriod` y `codePeriodOf` para la prueba e2e del mock; en el resto de `src/`, solo como tipo. Fuera de las propias piezas `src/auth/auth0-*`, solo las importa `src/auth/auth.module.ts`, y ellas no importan controllers, services ni DTOs. `src/mock-api/` solo guarda el roster de ejemplo; las rutas de asistencia viven en `src/attendance/` y se montan siempre.

## Probar con Swagger

1. Con el servicio en marcha (`pnpm dev`), abre `http://localhost:3000/docs` (o el mismo puerto que uses con `PORT`).
2. En la sección **health**, abre `GET /health` → **Try it out** → **Execute**.
3. La respuesta debe ser `200` con cuerpo `{ "status": "ok" }`.

El documento OpenAPI en JSON está en `/docs-json`.

Otros comandos, desde `api-router/`:

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm test:ci
pnpm build
```

- `pnpm typecheck` — comprobación de tipos.
- `pnpm lint` — ESLint sobre `src/` y `test/`.
- `pnpm test` — pruebas e2e de `/health`, Swagger, auth (incluidas la caché de claves del JWKS y los 503 de Auth0), organizaciones, cursos, el registro de fallos y el mock del contrato, incluidos sus errores (`test/mock-api-errors.e2e-spec.ts`).
- `pnpm test:ci` — la suite e2e para CI, sin Docker ni servicios externos.
- `pnpm build` — compilación a `dist/`.
