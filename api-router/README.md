# api-router

Servicio REST con NestJS y TypeScript. Recibe las peticiones de los frontends (Electron y web) y las adapta. Auth0 (`register`, `login`, `refresh`, `logout`, `me`) vive en `src/auth/`. `AuthService` orquesta los casos de uso y habla con Auth0 a través del puerto `IdentityProvider`. Lo implementan las piezas `auth0-*`: el cliente de Auth0, la configuración, la verificación del access token y la caché de las claves de firma, que guarda el JWKS 5 minutos. La capa de cada pieza está en el [mapa de capas](../docs/ARCHITECTURE.md#mapa-de-capas). Tras login, register o `me`, el router solo llama a `afterAuth({ email })` de [`sdk/`](../sdk/) (`atempo-sdk`, `file:../sdk`) cuando la identidad tiene correo verificado. El router traduce HTTP y delega las reglas de negocio en la SDK: las de la sesión web (el perfil web y la normalización del correo) y las de la pestaña Hoy en `src/attendance/` (abrir y cerrar sesiones, código del QR, correcciones y llegadas), descritas más abajo.

## Administración HTTP

Los módulos `organization/`, `person/` y `course/` delegan en `atempo-sdk`. La SDK lee el directorio desde `api-postgresql` y confirma sus escrituras con control de revisión. PostgreSQL conserva la organización, las personas, los cursos, las asignaciones y las sesiones programadas entre reinicios del router.

- **Directorio.** `POST /organizations`, `GET` y `PATCH /organizations/:organizationId`, `POST` y `GET /organizations/:organizationId/people`, `GET`, `PATCH` y `DELETE /people/:personId`. Cambiar el correo normalizado de la persona administradora devuelve 403 `FORBIDDEN`. Retirar el rol de alumno con matrículas de planificación activas devuelve 400 `VALIDATION`. Borrar al alumno quita sus matrículas de planificación en su organización y avanza la versión de los cursos afectados en la misma escritura.
- **Cursos.** `POST` y `GET /organizations/:organizationId/courses`, `GET`, `PATCH` y `DELETE /organizations/:organizationId/courses/:courseId`. Con `?view=planning`, `POST` recibe `name`, `student_ids` y una asignación docente en `teacher_id` o en la lista no vacía `teacher_ids`. Si llegan ambos campos, `teacher_id` debe coincidir con el primer elemento de `teacher_ids`. Las respuestas mantienen `teacher_id` para el primer docente y devuelven `teacher_ids` si hay varios. Un curso histórico con `teacher_id` conserva esa asignación. `PATCH` requiere la `version` entera positiva de la ficha leída. Sus campos `name`, `teacher_id`, `teacher_ids` y `student_ids` son opcionales. Un campo omitido conserva su valor. Si se envía la asignación docente o `student_ids`, se sustituye la selección correspondiente. `student_ids: []` retira todas las matrículas de planificación. Las lecturas, el alta y la edición devuelven `id`, `organization_id` y `version` junto con los datos del curso. Un curso nuevo empieza en versión 1. La edición confirmada avanza su versión y una versión obsoleta devuelve 409. Vuelve a leer el curso antes de editarlo de nuevo. La API confirma el curso y sus asignaciones juntos. Las rutas sin el parámetro usan el contrato operativo.
- **Reintento de un alta de planificación.** `POST` admite `Idempotency-Key` con un UUID. Mientras el resultado sea incierto, repite el mismo contenido con la misma clave. El recibo se guarda junto con el curso, se identifica por organización, identidad y clave y se comprueba antes de validar las asignaciones. Si existe el recibo, repetir la solicitud devuelve 201 con el estado vigente del curso original. Un rechazo 400 `VALIDATION` de la propuesta permite corregir los datos y presentar un alta con una clave nueva. Reutilizar la clave con contenido distinto o tras borrar el curso devuelve 409.
- **Matrículas de cursos operativos:** `GET .../courses/:courseId/students` lista los alumnos. `POST` y `GET .../courses/:courseId/people` matriculan y consultan personas. `DELETE .../courses/:courseId/people/:personId` quita una matrícula y devuelve 204.
- **Sesiones programadas.** `GET` y `POST /organizations/:organizationId/courses/:courseId/sessions`, `PATCH` y `DELETE` en la misma ruta con `/:sessionId`. El alta recibe `{date,starts_at,ends_at,room}`, con la fecha `YYYY-MM-DD` y las horas locales `HH:mm`. `PATCH` recibe esos campos y la `version` entera, positiva y segura de la ficha leída. Una versión ausente o inválida devuelve 400. La edición confirmada incrementa la versión en la misma escritura. Una versión obsoleta devuelve 409 `SCHEDULED_SESSION_VERSION_CONFLICT` y conserva la sesión vigente. Consulta la ficha de nuevo antes de editar. Las respuestas de sesión incluyen `id`, `organization_id`, `course_id` y `version`. Las altas individuales y por lotes empiezan en versión 1. Las sesiones históricas sin versión se leen como versión 1. `POST .../sessions/batch` usa `dates` en lugar de `date` y recibe hasta 366 candidatas. Confirma juntas las nuevas ocurrencias, omite duplicados y devuelve `{sessions,candidate_count,skipped_count}`.

El router verifica el JWT de Auth0 y exige una persona administradora activa en la organización consultada para las operaciones de gestión. El alta inicial acepta una identidad de Auth0 que registre su propio correo. El cliente usa `Authorization: Bearer` o la cookie web `atempo_access`. Para la cookie, el origen debe coincidir con `ATEMPO_WEB_ORIGIN`. Una lectura `GET` también admite que falte el origen. Un origen distinto devuelve 403 `WEB_ORIGIN_NOT_ALLOWED`. La falta de autorización devuelve 401 o 403 según la causa. Si falla la consulta de autenticación al directorio, devuelve HTTP 503 con `statusCode: 503`, `error: "Service Unavailable"`, `message: "El directorio no está disponible en este momento."` y `code: "POSTGRES_API_UNAVAILABLE"`. Los fallos de persistencia del directorio también devuelven 503 `POSTGRES_API_UNAVAILABLE`. Si se agotan los reintentos ante un conflicto de revisión, devuelve 409.

### Emisión de invitaciones

Con el directorio persistente, `POST /organizations/:organizationId/people` exige un administrador activo de esa organización con correo verificado por el router. Guarda la ficha pendiente y su invitación de 48 horas en la misma escritura. Responde `201` con el DTO de persona y `invitation_status: "pending"`. El listado de personas conserva la ficha pendiente. El correo se guarda recortado y en minúsculas. Un correo ya registrado devuelve `409 CONFLICT` con un mensaje que omite la organización a la que pertenece.

## Próxima clase del alumno

`GET /students/me/next-scheduled-session?time_zone=Europe%2FMadrid` exige `Authorization: Bearer <accessToken>` de Auth0. El router comprueba el correo de la identidad de Auth0. La SDK usa el correo verificado y normalizado para identificar al alumno, leer sus matrículas y consultar el calendario de planificación persistido en PostgreSQL. `time_zone` es el único parámetro admitido y debe contener una zona horaria IANA. El router usa esa zona para convertir el instante de recepción al día y minuto civiles del cliente. La SDK elige el primer inicio posterior a ese minuto.

La respuesta `200` lleva `Cache-Control: no-store` y devuelve `{ "session": { "date": "2026-12-15", "starts_at": "09:00", "course_name": "Matemáticas" } }`. `date` usa `YYYY-MM-DD` y `starts_at` usa `HH:mm`. Si el alumno carece de matrícula o de sesiones futuras, devuelve `{ "session": null }`.

| Estado | Código | Causa |
| --- | --- | --- |
| `400` | `VALIDATION_FAILED` | Zona ausente, inválida o repetida, o un parámetro adicional. |
| `401` | `INVALID_TOKEN` | Bearer ausente, inválido o caducado. |
| `403` | `FORBIDDEN` | Correo sin verificar o identidad sin perfil de alumno en el directorio. |
| `503` | `AUTH_PROVIDER_UNAVAILABLE` | Auth0 falla o falta su configuración. |
| `503` | `POSTGRES_API_UNAVAILABLE` | Falla la lectura del directorio o falta su configuración. |

## Resumen de la organización

`GET /organization/dashboard?time_zone=Europe%2FMadrid` devuelve el Resumen del mes de la organización de quien pide, sin cambiar ningún registro. Acepta `Authorization: Bearer <accessToken>` o la cookie web `atempo_access`. Una petición con la cookie debe llegar desde `ATEMPO_WEB_ORIGIN` o sin `Origin`. La SDK identifica a la persona por el correo del token y exige que sea `organization_admin` con la invitación activa. La ruta no recibe identificadores. `time_zone` es el único parámetro admitido y debe contener una zona horaria IANA.

La respuesta `200` lleva `Cache-Control: no-store` y tiene la forma del tipo `OrganizationDashboard` de `atempo-sdk`: `organization`, `period { from, to }`, `profile { name, initials, role }`, `reviewStudentCount`, `provisional`, `courses`, `students`, `pending` y `quality`. `profile.role` es la clave `organization.roles.administration`.

La organización, las personas y los cursos de planificación salen del directorio, en `api-postgresql`. Las sesiones y sus registros salen de la [API operativa](../api-sqlite/README.md#api-operativa) de `api-sqlite`: `session.course_id` es el id del curso y `attendance.student_id` el de la persona. Cada petición los lee de nuevo y una organización sin cursos no consulta la API operativa. Las marcas del panel Hoy y del fichaje por QR (`teacher_sessions`) carecen de organización y quedan fuera del Resumen. Una organización sin registros en la API operativa ve sus cursos sin datos.

- **Período:** el mes natural del día actual en `time_zone`. Una sesión pertenece a él según la fecha de su inicio en esa zona. Las métricas y los patrones usan solo las sesiones `closed` del período.
- **Cursos:** todos los de la organización, ordenados por nombre. `teacher` une con `, ` los nombres de su profesorado.
- **Métricas:** `absences` y `delays` son `{ count, base, percentage }`, con `percentage` igual a `count / base × 100` y un decimal. Con base cero valen `{ count: 0, base: 0, percentage: null }`.
  - Ausencias: `count` suma los registros `absent` y `notified_absence`; `base` suma por sesión el mayor de `expected_count` y el número de registros. Si una sesión cerrada del curso carece de `expected_count` o tiene menos registros que esa cifra, los tres campos son `null`.
  - Retrasos: `count` suma los registros `present_late` y `base` los registros `present` y `present_late`.
- **Campos fijos:** `justifiedAbsences` es `0` y todos los `provisional` son `false`. El modelo de asistencia carece de ausencias justificadas.
- **Estudiantes a revisar:** por estudiante y curso, sobre las sesiones cerradas en las que tiene registro, de la más reciente a la más antigua. El patrón `absence` pide 3 o más ausencias en las 5 últimas y el patrón `delay`, 4 o más retrasos en las 6 últimas. `sessions` es el número de sesiones de la ventana, que puede ser menor. `students` tiene una entrada por estudiante de la organización con algún patrón, ordenada por nombre, con los cursos detectados unidos por `, ` y como mucho un patrón de cada tipo, el de mayor `count`. `reviewStudentCount` es el número de entradas. El registro de alguien que ya no está en el directorio cuenta en las métricas del curso.
- **Pendientes:** `pending` es `[{ "kind": "openSessions", "count": n }]`, con las sesiones `open` o `closing` del período, también cuando es `0`. No incluye justificantes ni correcciones por confirmar, porque ningún almacén los guarda.
- **Calidad:** sin sesiones cerradas en el período, `quality` lleva solo `organization.quality.noClosedSessions`. Con alguna, lleva `organization.quality.closedSessionsOnly` con `values.count`, las sesiones sin cerrar. Añade `organization.quality.missingRecords` si a una sesión cerrada le faltan registros y `organization.quality.unknownBase` si alguna métrica tiene `percentage` nulo.

| Estado | Código | Causa |
| --- | --- | --- |
| `400` | `VALIDATION_FAILED` | Zona ausente, inválida o repetida, o un parámetro adicional. |
| `401` | `UNAUTHENTICATED` o `INVALID_TOKEN` | Faltan el Bearer y la cookie, o el token es inválido o ha caducado. |
| `403` | `WEB_ORIGIN_NOT_ALLOWED` | Cookie enviada desde otro origen. |
| `403` | `FORBIDDEN` | La cuenta no es administradora activa de una organización. |
| `503` | `AUTH_PROVIDER_UNAVAILABLE` | Auth0 falla o falta su configuración. |
| `503` | `POSTGRES_API_UNAVAILABLE` | Falla la lectura del directorio o falta su configuración. |
| `503` | `SERVICE_UNAVAILABLE` | La API operativa falla, responde con otra forma o tarda más de 5 segundos, o falta su configuración. |

El router localiza `api-sqlite` con `API_SQLITE_URL` y necesita `ATEMPO_SQLITE_SERVICE_TOKEN`, la misma credencial que `api-sqlite`, que se queda en el servidor. Cada 503 `SERVICE_UNAVAILABLE` de esta ruta deja la línea `<código> en api-sqlite (<reason>)`, con el código `CONFIGURATION` o `PERSISTENCE`.

## Sesión y autenticación

Expone `GET /health`, `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout` y `GET /auth/me`. Electron y web usan los mismos paths. Electron intercambia tokens en JSON; la web, con origen `ATEMPO_WEB_ORIGIN`, guarda access y refresh en cookies HttpOnly. `POST /auth/register` desde la web es el alta de una organización: fija las cookies del alta y devuelve `profile: admin` y `person: null` en la respuesta de registro. `POST /organizations` crea la organización y su persona administradora. `GET /auth/me` con Bearer devuelve `{ "email", "person" }`; con cookie de access y un perfil disponible, `{ "email", "profile", "person" }`, con el perfil derivado del JWT verificado (no de `atempo_identity`) que decide `findWebProfile` de la SDK: en la demo aislada, el de sus dos correos; con directorio persistente, `admin` para una persona activa `organization_admin` y `student` para una persona activa con rol de alumno. `person` es la ficha activa del correo autenticado y tiene la forma de `GET /people/:personId`. Con directorio persistente, el correo debe estar verificado: `GET /auth/me` devuelve `{ "email", "person": null }` si no lo está, tanto con Bearer como con cookie; en este último caso la respuesta no incluye `profile`. `afterAuth` devuelve `person: null` si la ficha está pendiente o el directorio carece de una ficha para ese correo. `CONFIGURATION` o `PERSISTENCE` → 503 `POSTGRES_API_UNAVAILABLE`. `VALIDATION` → 400, no 503. Logout no llama a la SDK. El login verifica el token emitido antes de consultar la ficha y usa el correo verificado de ese token, no el correo escrito en las credenciales. Si el proveedor de autenticación no está disponible para verificar el token, responde 503 `AUTH_PROVIDER_UNAVAILABLE` sin consultar la ficha. Una identidad con correo sin verificar conserva el inicio provisional sin origen web y sin consultar el directorio; el login web exige correo verificado. Refresh consulta la SDK con una cuenta fuera de la demo para saber su perfil.

`POST /auth/check-in-session` comprueba la sesión web del alumno para abrir un QR. Exige el origen exacto `ATEMPO_WEB_ORIGIN` y la cookie `atempo_access`. Verifica el JWT de Auth0, el correo y el health de PostgreSQL. Con directorio persistente también consulta la ficha y exige que esté activa y tenga el rol de alumno; con la demo aislada usa el perfil de alumno de la demo. Devuelve 200 con `{ email, profile: "student", person: null }`, con el correo normalizado y `Cache-Control: no-store`. Una cookie ausente o inválida devuelve 401. Un origen indebido o un perfil distinto devuelve 403 `WEB_ORIGIN_NOT_ALLOWED` o `CHECK_IN_STUDENT_REQUIRED`, respectivamente. Si falla el health de PostgreSQL o la consulta necesaria al directorio, devuelve 503 `POSTGRES_API_UNAVAILABLE`.

### Canje de invitaciones

`POST /auth/invitations/redeem` acepta `Authorization: Bearer <accessToken>` de Auth0 o la cookie `atempo_access` con el `Origin` exacto de `ATEMPO_WEB_ORIGIN`. El cuerpo JSON contiene solo `{ "token": "…" }`, con 43 caracteres Base64URL. El correo verificado de la identidad de Auth0 debe coincidir con el del destinatario.

La respuesta `200` lleva `Cache-Control: no-store` y devuelve el DTO de la misma ficha con `invitation_status: "active"`. La organización y el rol salen de la invitación persistida. La escritura activa la ficha y consume el enlace juntos. Las respuestas públicas llevan los campos del DTO de persona y mantienen privados el token, su huella y los demás metadatos del enlace.

| Estado | Código | Causa |
| --- | --- | --- |
| `400` | `VALIDATION` | El JSON está mal formado, falta el token, su forma es inválida o el cuerpo contiene campos adicionales. |
| `401` | `UNAUTHENTICATED`, `INVALID_TOKEN` | Falta una credencial admitida o el token de Auth0 es inválido o ha caducado. |
| `403` | `FORBIDDEN` | El correo de la identidad carece de verificación o difiere del de la invitación. |
| `403` | `WEB_ORIGIN_NOT_ALLOWED` | El `Origin` de la solicitud con cookie falta o difiere del configurado. |
| `404` | `NOT_FOUND` | El enlace es desconocido o está revocado. |
| `409` | `INVITATION_EXPIRED`, `INVITATION_ALREADY_USED` | El enlace ha caducado o ya se canjeó. |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | La solicitud requiere `Content-Type: application/json`. |
| `503` | `POSTGRES_API_UNAVAILABLE` | Falla el directorio o falta su configuración. |
| `503` | `AUTH_PROVIDER_NOT_CONFIGURED`, `AUTH_PROVIDER_UNAVAILABLE` | Falta la configuración de Auth0 o falla la consulta de sus claves. |

Si el JSON de canje está mal formado, el error no devuelve ni registra fragmentos del cuerpo.

## Registro de fallos

Cada 503 `POSTGRES_API_UNAVAILABLE` deja una línea de error con el código del `AppError` (`CONFIGURATION` o `PERSISTENCE`), el servicio `api-postgresql` y la causa, con el formato común más un texto fijo propio: `tiempo agotado`, cuando la causa es el tiempo agotado de una petición. Un 500 `INTERNAL_ERROR` deja el tipo de la excepción y la causa con ese mismo formato, más las líneas de la traza sin el mensaje; si lo lanzado no es un `Error`, solo `sin código`. El registro no lleva el objeto del error, mensajes libres, datos de conexión ni datos de la petición. La tabla de causas y los puntos que escriben la línea están en [«Registro de fallos»](../docs/ARCHITECTURE.md#registro-de-fallos).

## Rutas de asistencia (contrato API v1)

El router monta los ocho endpoints del contrato API v1 de la pestaña Hoy del panel del profesor.

- `GET /sessions?date=YYYY-MM-DD`
- `GET /sessions/:sessionId`
- `GET /sessions/:sessionId/attendances`
- `POST /sessions/:sessionId/open`
- `POST /sessions/:sessionId/close`
- `GET /sessions/:sessionId/check-in-code`
- `PUT /sessions/:sessionId/attendances/:studentId`
- `GET /courses/:courseId/students`

En modo persistente, las rutas del panel exigen un correo verificado y una ficha activa de profesor asignado al curso de la misma organización. Las sesiones y sus alumnos salen de la planificación: el panel incluye las fichas activas asignadas al curso y usa sus identificadores persistentes, también con `API_MOCK=true`. Una sesión o un curso sin acceso no se muestra. En la demo aislada se usa la clase de ejemplo. Las asignaciones se gestionan por las [rutas de administración](#administración-http).

En asistencia persistente, el día actual y las horas civiles de las sesiones programadas se interpretan en `Europe/Madrid`, con el desfase que corresponda a la fecha. Una hora que no existe por el adelanto del reloj se rechaza al obtener la sesión; si se repite al atrasar el reloj, se usa la primera ocurrencia.

`AttendanceService` delega las operaciones de asistencia en `createSdk().teacherSessions`. La SDK guarda en `api-sqlite` la sesión, su hora de apertura y los registros de asistencia vigentes, incluidos los datos de la última corrección. El router conserva la validación, HTTP y autenticación, y usa `src/attendance/map-attendance-error.ts` para traducir los errores de la SDK. Si la persistencia no está disponible, responde `503 SERVICE_UNAVAILABLE`.

El motivo de una corrección es opcional: sin él, o vacío, el registro guarda `reason: null`. En una corrección a `present` o `late`, no enviar `checkedInAt` conserva la hora del registro y enviar `checkedInAt: null` la deja vacía. Una corrección a `absent` no admite `checkedInAt`, ni siquiera `null`: responde `400 VALIDATION_FAILED`.

En la demo aislada, `API_MOCK=true` aporta una clase de AI Engineering cada día (09:00–18:00, `+01:00`, margen de 10 minutos) con 16 alumnos de ejemplo. El volumen `api-sqlite-data` conserva el estado entre reinicios del router.

Los ocho endpoints pasan por `BearerGuard` (`src/shared/bearer.guard.ts`). El guard comprueba que llegue `Authorization: Bearer` con un token no vacío o la cookie `atempo_access` enviada desde `ATEMPO_WEB_ORIGIN`. Un `GET` también admite que falte el origen. Si faltan el token y la cookie, responde `401 UNAUTHENTICATED`. Con la cookie desde otro origen, responde `403 WEB_ORIGIN_NOT_ALLOWED`. Las rutas de administración usan el mismo guard y aplican las comprobaciones adicionales de [Administración HTTP](#administración-http).

`POST /check-ins` registra la llegada del alumno con `{ "code" }`, las 6 cifras del QR. Acepta el Bearer de Electron o la cookie `atempo_access` de la web, esta solo desde `ATEMPO_WEB_ORIGIN`. La web añade el campo opcional `expected_email` con el correo verificado al iniciar el fichaje. Con ese campo, el router exige la cookie desde el origen web y comprueba el perfil antes de comparar el correo. Una cuenta autenticada con perfil de administrador u otro perfil distinto de alumno recibe 403 `CHECK_IN_STUDENT_REQUIRED`. Si la cuenta tiene perfil de alumno y `expected_email` difiere del correo autenticado, devuelve 409 `CHECK_IN_SESSION_CHANGED` antes de consultar la lista.

El router verifica el JWT de Auth0 y la SDK comprueba el correo y la salud de PostgreSQL. Con directorio persistente, el fichaje exige una ficha activa de alumno y busca sus sesiones programadas para el día. Solo continúa si exactamente una está abierta; una lista sin coincidencias o con varias devuelve 403 `STUDENT_NOT_ENROLLED`. La matrícula se comprueba de nuevo en cada intento de escritura. El historial usa el identificador de la ficha persistente, incluso con `API_MOCK=true`. Con la demo aislada se usa la lista de ejemplo. Un fallo del health de PostgreSQL o de la consulta de perfil devuelve 503 `POSTGRES_API_UNAVAILABLE`. Un fallo de configuración o persistencia al consultar el roster o el panel devuelve 503 `SERVICE_UNAVAILABLE`.

El código sale de la SDK (`sdk/src/domain/check-in-code.ts`) y cambia cada 30 segundos con la misma regla que la web del alumno (`web/src/student/classCode.ts`). Vale el del periodo actual y el anterior. La ruta devuelve `201` para una llegada nueva. La marca como presente hasta el inicio más `lateMinutes`, ese instante incluido, y como tarde después. Devuelve `200` si ya estaba registrada, `400 CHECK_IN_CODE_EXPIRED` si el código caducó, `400 CHECK_IN_CODE_INVALID` si falta la lista abierta o el código es incorrecto, y `404 STUDENT_NOT_ENROLLED` si el correo falta en la lista.

Para recuperar la confirmación de un intento, la web envía también `attempt_id` (UUID v4) en `POST /check-ins`. Este campo exige `expected_email`. Solo una llegada nueva genera un recibo, que queda asociado al intento, al alumno autenticado y a la sesión de clase en la que fichó.

En los fichajes con cookie se admite también `X-Atempo-Expected-Student` con el correo esperado, normalizado y codificado con `encodeURIComponent`. Si el correo de la cabecera difiere del correo verificado, el router devuelve `409 WEB_SESSION_CHANGED`. Los fichajes web con correo esperado devuelven en `200` o `201` dos cabeceras canónicas. `X-Atempo-CheckIn-Session` contiene el identificador de la clase codificado con `encodeURIComponent` y `X-Atempo-CheckIn-Date` contiene la fecha de inicio programada, en formato `YYYY-MM-DD`. El cuerpo conserva el mismo formato de la marca.

En todas las variantes de `POST /check-ins`, el registro que recibe el alumno lleva `reason: null`. El campo `updatedBy` muestra el identificador del propio alumno si él hizo la última actualización y vale `null` en los demás casos. En la lista del profesor se conservan el autor y el motivo de la corrección.

`POST /check-ins/receipt` es una consulta de solo lectura. Recibe `expected_email` y `attempt_id`. El campo opcional `session_id` limita la consulta a esa clase. Exige la cookie de alumno desde `ATEMPO_WEB_ORIGIN` y el mismo cotejo del correo que el fichaje web. Una cookie ausente o inválida recibe `401`, un origen o perfil indebido recibe `403` y un correo distinto al autenticado recibe `409 CHECK_IN_SESSION_CHANGED`.

El recibo se puede consultar aunque haya caducado el QR o se haya cerrado la lista. La respuesta `200` lleva `Cache-Control: no-store` y devuelve solo `status` (`present` o `late`), `checkedInAt` y `updatedAt`, tal como quedaron al registrar la llegada. También incluye las dos cabeceras canónicas de la sesión de clase. Una corrección posterior conserva el recibo original. Un intento inexistente, de otro alumno o de otra clase al indicar `session_id` recibe el mismo `404 CHECK_IN_RECEIPT_NOT_FOUND`. Un fallo de persistencia devuelve `503 SERVICE_UNAVAILABLE`.

`GET /students/me/attendances` devuelve la marca vigente del alumno por sesión desde la misma persistencia que usa Hoy. El router elige al alumno por el correo del token verificado, con independencia de los parámetros de consulta. Acepta `Authorization: Bearer` con prioridad sobre `atempo_access`. Con cookie admite el `ATEMPO_WEB_ORIGIN` configurado o una petición sin `Origin`. Otro origen recibe `403 WEB_ORIGIN_NOT_ALLOWED`. Una sesión ausente o inválida recibe `401`. La respuesta lleva `Cache-Control: no-store`. En un `200` autenticado por cookie, el router añade `X-Atempo-Student-Email` con el correo verificado de esa consulta, normalizado y codificado con `encodeURIComponent`. La web usa la cabecera para vincular la respuesta con el perfil activo.

Un `200` devuelve el mismo array con cookie o Bearer. Cada objeto contiene `sessionId` (`string`), `date` (`YYYY-MM-DD` de la clase guardada), `checkedInAt` (`string` o `null`) y `status` (`present`, `late` o `absent`). La web y Electron aceptan un separador `T` o un espacio entre la fecha y la hora en `checkedInAt`. El historial omite las marcas pendientes y ordena por el instante de inicio descendente, con desempate por `sessionId`. En el directorio persistente, un alumno activo sin marcas recibe `200` con `[]`; un correo sin ficha activa de alumno recibe `404 STUDENT_NOT_ENROLLED`. Un fallo de persistencia recibe `503 SERVICE_UNAVAILABLE`.

Los errores siguen la sección «Errores» del contrato: `statusCode`, `error`, `code`, `message` y, en validación, `details`. Lo hacen `src/contract/` y el `exceptionFactory` del `ValidationPipe`, que valen también para los endpoints reales.

Compose publica el router en `127.0.0.1`. `AttendanceModule` monta las rutas del panel y las del alumno. La selección de la lista depende del modo del directorio, según las [rutas de asistencia](#rutas-de-asistencia-contrato-api-v1).

La autorización y las matrículas se leen de PostgreSQL, mientras que las marcas y avisos se escriben en SQLite. Esas operaciones no comparten una transacción: una revocación concurrente puede producirse entre la última comprobación de acceso y la escritura.

## Avisos de retraso y ausencia

El router monta tres rutas para los avisos. Con directorio persistente, el alumno debe tener una ficha activa y estar asignado a una única sesión programada en la fecha del aviso; sin esa coincidencia única, el envío devuelve 403 `STUDENT_NOT_ENROLLED`. El curso y el horario salen de esa sesión. La lista de un curso está reservada a su profesorado activo asignado. La demo aislada usa la clase de la plantilla (`course-ai-engineering`). La SDK decide las reglas y guarda los avisos en `api-sqlite`. Las tres rutas necesitan `API_SQLITE_URL`, `ATEMPO_SQLITE_SERVICE_TOKEN` y una identidad de Auth0 con correo verificado. Responden con `Cache-Control: no-store`.

| Ruta | Quién | Credencial | Respuesta |
| --- | --- | --- | --- |
| `POST /students/me/notices` | Alumno matriculado | Bearer, o cookie `atempo_access` con `Origin` igual a `ATEMPO_WEB_ORIGIN` | `201` con un aviso nuevo; `200` si ese aviso ya estaba guardado |
| `GET /students/me/notices` | Alumno matriculado | Bearer, o cookie `atempo_access` desde la web o sin `Origin` | `200` con sus avisos |
| `GET /courses/:courseId/notices` | Profesor asignado al curso | Solo Bearer | `200` con los avisos de la clase |

El alumno sale del correo verificado del token. El `POST` recibe `{ id, kind, date, arrivalTime?, reason?, expected_email? }`: `id` es un UUID v4, `kind` es `late` o `absence`, `date` va en `YYYY-MM-DD` y `arrivalTime` en `HH:MM`. Con cookie, `expected_email` es obligatorio y tiene que coincidir con el correo verificado. Cada aviso de la respuesta lleva `id`, `courseId`, `courseName`, `studentId`, `studentName`, `kind`, `date`, `arrivalTime`, `reason` y `createdAt`. Las listas van por fecha de clase descendente y, dentro de cada día, por recepción descendente. En el `GET` del alumno con cookie, `X-Atempo-Student-Email` lleva el correo verificado, como en el historial.

El aviso vale para hoy o una fecha posterior, de lunes a viernes. Un retraso lleva una hora posterior al inicio y anterior al fin de la clase, y una ausencia va sin hora. En la demo, el horario es de 09:00 a 18:00. `reason` admite hasta 500 caracteres, se guarda recortado y, vacío, queda en `null`. Reenviar el mismo `id` con los mismos datos deja un solo aviso. Las reglas se aplican también al reenvío.

| Estado | Código | Caso |
| --- | --- | --- |
| `400` | `VALIDATION_FAILED` | Cuerpo con forma no válida, o `expected_email` ausente con cookie |
| `400` | `NOTICE_DATE_PAST`, `NOTICE_NO_CLASS_THAT_DAY` | Fecha anterior a hoy o sin clase |
| `400` | `NOTICE_ARRIVAL_REQUIRED`, `NOTICE_ARRIVAL_OUT_OF_CLASS`, `NOTICE_ARRIVAL_NOT_ALLOWED` | Retraso sin hora o con hora fuera de la clase, o ausencia con hora |
| `400` | `NOTICE_REASON_TOO_LONG` | Motivo de más de 500 caracteres |
| `401` | `UNAUTHENTICATED` | Ruta del alumno sin Bearer ni cookie |
| `401` | `INVALID_TOKEN` | Token inválido o caducado, o ruta de la clase sin Bearer |
| `403` | `FORBIDDEN` | Correo sin verificar o perfil sin acceso al curso |
| `403` | `STUDENT_NOT_ENROLLED` | La fecha no tiene una única sesión asignada al alumno |
| `403` | `WEB_ORIGIN_NOT_ALLOWED` | Cookie desde otro origen |
| `404` | `STUDENT_NOT_ENROLLED`, `COURSE_NOT_FOUND` | Correo sin matrícula en la clase, o curso inexistente |
| `409` | `WEB_SESSION_CHANGED` | `expected_email` distinto del correo verificado |
| `409` | `NOTICE_ID_TAKEN` | El `id` ya se usó con otros datos; el aviso original se conserva |
| `503` | `SERVICE_UNAVAILABLE` | `api-sqlite` no disponible, o falta la credencial de servicio o la rechaza |

## Arranque

Desde `api-router/`:

```sh
pnpm install
pnpm dev
```

Por defecto escucha en el puerto `3000`. Puedes usar la variable `PORT`. Si activas `API_MOCK=true` fuera de Compose, configura `API_SQLITE_URL` con la URL del servicio de persistencia, por ejemplo `http://127.0.0.1:3002`, y para los avisos `ATEMPO_SQLITE_SERVICE_TOKEN` con la misma credencial que `api-sqlite`.

Para repetir la prueba de reinicio con SQLite en disco, arranca una instancia desechable de `api-sqlite` y pasa su URL al proceso de Jest en `ATEMPO_TEST_SQLITE_URL`. Ejecuta `pnpm test --runInBand teacher-session-persistence`.

## Tendencias con Groq

`POST /trends` acepta `Authorization: Bearer <accessToken>` o la cookie `atempo_access` enviada desde `ATEMPO_WEB_ORIGIN`. Si llegan ambas credenciales, usa la cabecera. El router verifica la sesión antes de consultar la SDK o Groq. Si falta la credencial, responde `401 UNAUTHENTICATED`; si el token es inválido o ha caducado, `401 INVALID_TOKEN`. Una cookie enviada desde otro origen o sin `Origin` recibe `403 WEB_ORIGIN_NOT_ALLOWED`. Si Auth0 no está configurado o falla la consulta de sus claves, responde `503 AUTH_PROVIDER_NOT_CONFIGURED` o `503 AUTH_PROVIDER_UNAVAILABLE`.

`POST /trends` usa `GROQ_API_KEY` para detectar tendencias de asistencia y responde `502 AI_UNAVAILABLE` si falta la clave. Cuando `GROQ_MODEL` está vacío, el router usa el modelo de `src/config/groq.config.ts`. Las variables de Groq figuran en [`.env.example`](.env.example). La clave solo vive en el servidor.

## Auth0

Configura `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET` y `AUTH0_AUDIENCE` en el `.env` local de la raíz antes de iniciar Compose. `AUTH0_DOMAIN` es el dominio HTTPS del tenant y `AUTH0_AUDIENCE` es el API Identifier configurado en Auth0. Compose solo pasa estas variables al servicio `api-router`; el secreto no entra en los frontends ni se versiona. La aplicación Auth0 debe tener Password Grant y acceso a la conexión de usuarios. En la demo aislada, las cuentas `profesor@atempo.test` y `ada.lopez@clase.test` entran con el perfil de demo. Con directorio persistente, el login web admite a personas activas con rol `organization_admin` o `student`. Esas reglas y la lista de correos de la demo viven en la SDK (`sdk/src/domain/web-profile.ts`).

`POST /auth/login` recibe `{ "email": "...", "password": "..." }`. Sin origen web responde `{ "accessToken": "...", "expiresIn": 3600, "refreshToken": "..." }` cuando Auth0 incluye duración y refresh. Con origen `ATEMPO_WEB_ORIGIN` (por defecto `http://localhost:5191`) responde `{ "email", "profile", "person" }`, fija cookies HttpOnly `atempo_access`, `atempo_refresh` y `atempo_identity` (`SameSite=Lax`, `Path=/`, `Secure` en HTTPS, sin `Max-Age`) y no incluye tokens en el JSON. Con origen web, admite las dos cuentas de la demo aislada o, con directorio persistente, a personas activas con rol `organization_admin` o `student`; una cuenta sin perfil admitido recibe `401` `INVALID_CREDENTIALS`. Credenciales rechazadas o un origen distinto del configurado cuando se envía `Origin` devuelven `401` o `403`. El login web también devuelve `401 INVALID_CREDENTIALS` si Auth0 no entrega un refresh token no vacío: no cambia las cookies de la sesión anterior.

`POST /auth/register` recibe el mismo cuerpo. Con origen web responde `201` con `{ "email", "profile", "person" }` y las mismas cookies. Sin origen web responde `201` con `{ "userId", "token", "refreshToken" }`.

- `400 VALIDATION_FAILED` indica datos no válidos y puede identificar los campos en `details[].field`. `400 VALIDATION` indica una solicitud no válida.
- `400 SIGNUP_WEAK_PASSWORD` indica una infracción confirmada de la política de contraseña.
- `400 INVALID_SIGNUP` indica un rechazo genérico, incluidos `invalid_signup` y el `BadRequestError` estructurado de Auth0 sin una señal más específica. La respuesta pública es la misma para cualquier causa interna de ese rechazo.
- `409 USER_EXISTS` indica que el proveedor comunicó explícitamente que la cuenta existe.
- `503` con `AUTH_PROVIDER_NOT_CONFIGURED`, `AUTH_PROVIDER_UNAVAILABLE`, `AUTH_PROVIDER_INVALID_RESPONSE` o `POSTGRES_API_UNAVAILABLE` indica un fallo del proveedor de identidad o del servicio de directorio. `SIGNUP_RETRY_UNAVAILABLE` indica que el almacén de intentos no está disponible o ha devuelto una respuesta inválida. `SIGNUP_RETRY_UNRESOLVED` indica que no se ha podido reservar el intento; la respuesta no revela si existe una cuenta. El cliente conserva el intento y ofrece una vía de ayuda sin repetir la creación de la cuenta.

Si la consulta de los datos de usuario de Auth0 falla por conexión, tiempo agotado (HTTP 408), límite de peticiones o error del servicio durante la verificación del registro, el router responde `503 AUTH_PROVIDER_UNAVAILABLE`. No sustituye la sesión anterior; el mismo intento puede volver a enviarse con su clave.

El registro web admite la cabecera opcional `Idempotency-Key` con un UUID v4. Cuando Auth0 confirma el alta, el router guarda el identificador de la cuenta en el estado interno del intento durante 30 minutos. Si el mismo correo y la misma clave llegan de nuevo, el router comprueba las credenciales y la identidad de la cuenta antes de abrir la sesión provisional. Esto permite recuperar el alta aunque el navegador haya perdido la primera respuesta. Los errores del registro web siguen el contrato descrito arriba. El estado se guarda en PostgreSQL mediante `api-postgresql` y se comparte entre instancias y reinicios. La clave y el correo se guardan como huellas; la reserva atómica impide que dos instancias procesen a la vez el mismo intento. Requiere `API_POSTGRESQL_URL` y `ATEMPO_ADMIN_STATE_TOKEN` y la migración de intentos. Si el proveedor creó la cuenta pero el proceso cayó antes de confirmar su identificador en el almacén, el resultado queda incierto: no se adopta una cuenta existente solo por su correo o credenciales.

El router descarta la reserva no confirmada de esa ejecución si Auth0 rechaza el alta con una señal explícita de contraseña débil y estado 400, si responde 429, o si falta la configuración antes de enviar la solicitud. Así se puede volver a usar la misma clave después de corregir la contraseña o la configuración, o cuando el proveedor vuelva a estar disponible. Si no puede descartar la reserva, responde con un error temporal y no trata el resultado como seguro. Los fallos ambiguos, como una pérdida de conexión, un timeout o una respuesta de éxito malformada, no autorizan a repetir la creación como si el proveedor no hubiera creado la cuenta.

Cuando el registro web con clave termina correctamente, la respuesta incluye `X-Signup-Recovery-Proof`, expuesta por CORS. Si después queda sin resolver la creación de la organización y la sesión caduca o cambia, `POST /auth/signup-recovery` recupera la sesión provisional: exige el origen web configurado, el correo y la contraseña en el cuerpo, la clave original en `Idempotency-Key` y la prueba en `X-Signup-Recovery-Proof`. El router valida la firma y la vinculación al correo, la clave y el sujeto originales; también comprueba las credenciales y el token nuevo antes de reemplazar las cookies. Sin prueba válida o si la identidad no coincide, devuelve `401` y conserva la sesión anterior. Las rutas de administración siguen verificando el token y los permisos del directorio.

La prueba se firma con una clave derivada de `AUTH0_CLIENT_SECRET` y caduca a los 30 minutos; su uso también requiere las credenciales vigentes de la cuenta. Las pruebas anteriores sin caducidad no son válidas. Contiene datos del intento codificados, no cifrados: trátala como información sensible y evita registrarla. Reiniciar el router con el mismo secreto conserva su validez, pero rotar el secreto o usar valores distintos entre réplicas invalida pruebas pendientes y puede impedir recuperar un alta incierta. La web la conserva solo en la memoria de la pestaña; si la pierde, no puede usar esta recuperación.

Al iniciar sesión, registrar o recuperar desde la web, el router sustituye las cookies solo después de comprobar la nueva identidad. No revoca el refresh anterior ni el recibido en un rechazo, porque Auth0 puede revocar todo el grant compartido. Esos tokens pueden seguir vigentes hasta que caduquen; el logout explícito sigue solicitando la revocación. Si el registro falla, conserva la sesión anterior.

La sesión provisional usa la cookie HttpOnly `atempo_signup_recovery` para renovar antes de crear la persona del directorio. La prueba debe seguir vigente y corresponder al sujeto y correo verificados en el token renovado; sin ella se rechaza la renovación provisional. La cookie no concede acceso a rutas privadas sin los permisos del directorio.

`POST /organizations` también admite `Idempotency-Key` con un UUID v4. Para recuperar una respuesta perdida, repite el contenido con la misma clave y la misma cuenta autenticada. El router verifica el sujeto y el correo de la cuenta; el correo del cuerpo debe coincidir con el verificado. La SDK reconoce el alta anterior solo si la organización y su administradora siguen presentes y coinciden con los datos normalizados del intento. Si falta uno de los registros o los datos ya no coinciden, devuelve un conflicto; no basta con que coincida el documento. Sin la cabecera, el alta conserva su comportamiento habitual.

`POST /auth/refresh` con `{ "refreshToken" }` responde `{ "token", "refreshToken" }`; con origen web lee la cookie, llama a Auth0 y reescribe las cookies sin devolver tokens. `POST /auth/logout` con cuerpo revoca el refresh; con origen web revoca el de la cookie y la borra. `GET /auth/me` con `Authorization: Bearer` devuelve `{ "email", "person" }`; con cookie de access valida el JWT y, cuando hay perfil disponible, responde `{ "email", "profile", "person" }` según el correo de la identidad de Auth0. Con directorio persistente y correo sin verificar responde `{ "email", "person": null }`, sin `profile`. `atempo_identity` es informativa en login y refresh; el servidor no la usa para autorizar. `/health` y `/docs` son públicos. Las funciones de cookie están en `src/shared/cookies.ts`.

Con una cookie de acceso verificada para una cuenta sin persona ni perfil demo, `GET /auth/me` responde `401 WEB_PROFILE_UNAVAILABLE` y deja intactas las cookies. Esto permite corregir y reenviar el alta mientras el acceso provisional siga vigente. La web vuelve a comprobar el perfil cuando `POST /organizations` crea la persona administradora. Las credenciales caducadas o inválidas siguen el flujo habitual de renovación.

Durante el desarrollo, Vite envía `/api/*` al router y quita el prefijo `/api`. El destino por defecto es `http://localhost:3000` y se configura con `ATEMPO_API_ROUTER_PORT`.

### Correo verificado

Después de validar el JWT, el router usa sus campos `email` y `email_verified` si incluye el correo y un booleano. Si falta una de esas partes, consulta `/userinfo` con el mismo access token y toma ambos datos de esa respuesta. El sujeto `sub` debe coincidir con el del JWT firmado. Los datos presentes en ambas fuentes deben coincidir, con el correo normalizado. Una respuesta de respaldo sin sujeto o correo, o con datos contradictorios, devuelve `401 INVALID_TOKEN`.

El correo solo queda verificado si la fuente utilizada confirma `email_verified: true`. Una identidad válida con correo sin verificar recibe `403 FORBIDDEN` en las operaciones que exigen titularidad.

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

Para arrancar con Compose directamente, configura `ATEMPO_ADMIN_STATE_TOKEN` en el `.env` local. El router y `api-postgresql` reciben la misma credencial de servicio. Para los avisos de los alumnos y el [Resumen de la organización](#resumen-de-la-organización), configura también `ATEMPO_SQLITE_SERVICE_TOKEN`, que Compose entrega al router y a `api-sqlite`. Sin ella, las rutas de avisos responden `503` y el resto de la asistencia funciona. `pnpm run atempo` resuelve las dos credenciales; Compose directo no lee las que el lanzador genera en `.env.admin-state` y `.env.sqlite-service`. Compose monta `./api-router` y `./sdk` en el contenedor del router, donde se instala la SDK mediante `file:../sdk`. Pasa `API_POSTGRESQL_URL=http://api-postgresql:3001` y `API_SQLITE_URL=http://api-sqlite:3002`. Compose inicia `api-sqlite` como dependencia del router. También pasa `GROQ_API_KEY` y `GROQ_MODEL` sin montar el `.env` de la raíz.

En el Compose de producción (`docker-compose.production.yml`) el router fija `ATEMPO_PERSISTENCE=production`. Con esa variable, el arranque falla si falta `API_POSTGRESQL_URL`, `ATEMPO_ADMIN_STATE_TOKEN`, `API_SQLITE_URL` o `ATEMPO_WEB_ORIGIN`, y nombra la clave que falta sin mostrar su valor. `ATEMPO_WEB_ORIGIN` debe empezar por `https://` (es el origen de la web en el Worker, por ejemplo `https://atempo-web.<cuenta>.workers.dev`): CORS con credenciales, el guard de las cookies y el fichaje lo comparan con el `Origin` que llega. Un valor sin `https://` también impide el arranque. El autoservicio del alumno usa las fichas activas del directorio. Las rutas que leen o materializan la lista del panel de ejemplo devuelven `403 FORBIDDEN` en modo persistente. Las claves de producción están en [la raíz](../README.md#despliegue-de-producción).

Desde la raíz, instala y arranca el router con la API PostgreSQL. `setup` compila la SDK y prepara el entorno virtual de `api-sqlite`. La instalación con `--force` actualiza la copia de la SDK que usa el router si su volumen ya existía.

```sh
docker compose run --rm setup
docker compose run --rm --no-deps api-router pnpm install --frozen-lockfile --force
docker compose up api-router api-postgresql
```

El router queda en <http://localhost:3000>. `GET /health` debe devolver `{ "status": "ok" }` y la documentación interactiva está en <http://localhost:3000/docs>. Para pararlo, `Ctrl+C` o `docker compose stop api-router`.

Si ejecutas el router fuera de Compose, configura `API_POSTGRESQL_URL` con la dirección de la API PostgreSQL y usa el mismo token en ambos servicios. Para el Resumen de la organización o con `API_MOCK=true`, configura también `API_SQLITE_URL`; las rutas de avisos y el Resumen necesitan además `ATEMPO_SQLITE_SERVICE_TOKEN` en el router y en `api-sqlite`. Después de la instalación, `docker compose up api-router api-postgresql api-sqlite api-rustfs` arranca las cuatro APIs. Los almacenes PostgreSQL y RustFS arrancan como dependencias de sus servicios. Los datos de cada almacén persisten en su propio volumen.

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
