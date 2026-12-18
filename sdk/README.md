# atempo-sdk

Lógica de negocio de aTempo en las capas shared, dominio, aplicación, infraestructura y composición. `api-router/` la instala mediante `file:../sdk` y expone sus casos de uso por HTTP.

El directorio modela `PersonRecord` con `organization_id` e `invitation_status` y agrupa persona y roles en `OrganizationPerson`. El directorio incluye los cursos y las matrículas de los clientes del contrato operativo. La planificación añade sus cursos con profesor y alumnos asignados y sesiones por curso. `AssignedCourseCount` cuenta los dos tipos de asignación al comprobar la baja de un profesor. Tipos de dominio en `src/domain/`: `Uuid`, `DateOnly` (`scalars.ts`); `Email` (`email.ts`); `WebProfile` (`web-profile.ts`); `TaxId`, `IdentificationDocument`, `ContractAddress` (`identifier.ts`, `contract-address.ts`); `NonEmptyText`, `Phone` (`text.ts`). Los casos de uso parsean en el borde.

El router inyecta el puerto `AdminDirectoryStore` en `createSdk`. Su adaptador HTTP recupera el directorio desde `api-postgresql` y confirma cada mutación mediante una revisión. La SDK reintenta los conflictos sobre el último estado. Las pruebas pueden instanciar `createSdk` con los repositorios en memoria.

`createSdk().plannedAttendance` conecta la asistencia con la planificación. Obtiene en una misma revisión del directorio la persona activa, su rol y organización, y los cursos y las sesiones autorizados por asignación docente o matrícula. Usa `attendanceTimeZone` para convertir la planificación civil en instantes y un reloj inyectable para decidir el día de apertura, la vigencia del código y la llegada. El estado de la lista, las marcas y los recibos se guardan mediante `TeacherSessionRepository` usando el UUID planificado. Antes de abrir la lista, la SDK reserva la sesión en el directorio con la revisión de PostgreSQL y fija su planificación. Si no llegó a guardarse una lista, una edición o eliminación puede cancelar la generación de apertura en SQLite y confirmar el cambio con la revisión del directorio. La cancelación impide que una escritura tardía de esa generación guarde la lista. Si la lista existe, la sesión y su curso siguen protegidos. Si una lista histórica guardada no coincide con su planificación, la apertura devuelve un conflicto y ambos registros requieren conciliación manual.

Al crear o editar sesiones y antes de reservar una sesión guardada, la SDK rechaza las horas civiles inexistentes y los intervalos cuyo inicio no precede al fin en la zona de planificación. Para una hora repetida en el cambio de otoño usa el primer instante. Los códigos manuales de listas cerradas durante el período siguen contando para detectar colisiones; las listas antiguas sin fecha de cierre se tratan como posibles colisiones de forma conservadora.

`plannedAttendance.getNextScheduledSession({ actorEmail })` elige la primera sesión cuyo inicio es posterior al instante del servidor. Desempata por ID de curso y después por UUID de sesión. Devuelve `{ session, openSessions }` con la próxima clase (`session: null` si falta) y las listas abiertas de los cursos matriculados. Cada clase contiene `{ sessionId, date, startsAt, courseName }`, con fecha civil y hora programada. Una identidad sin perfil activo de alumno recibe `FORBIDDEN`.

La operación de directorio `getNextScheduledSession({ actorEmail, date, time })` consulta por fecha civil (`YYYY-MM-DD`) y minuto civil (`HH:mm`). Devuelve `{ date, startsAt, courseName }` o `null`.

`getOrganizationDashboard({ actorEmail, today, timeZone })` devuelve el `OrganizationDashboard` del mes de `today` para la organización de quien pide, sin escribir nada. `actorEmail` es el correo verificado por el servidor y `timeZone`, la zona IANA que da la fecha de cada sesión. Exige una persona `organization_admin` con la invitación activa; si no, devuelve `FORBIDDEN`. Lee la organización, las personas y los cursos de planificación del directorio, y las sesiones del puerto `OperationalSessionRepository` (`src/domain/operational-session-repository.ts`): `listSessionsByCourse(courseId)` y `findSessionWithAttendances(sessionId)`, este solo para las sesiones cerradas del mes. El cálculo está en `src/domain/organization-dashboard.ts` y sus reglas, en el [Resumen de la organización](../api-router/README.md#resumen-de-la-organización).

El adaptador `src/infrastructure/sqlite-operational-session-client.ts` consulta `GET /sessions?course_id=…` y `GET /sessions/{id}` de la [API operativa](../api-sqlite/README.md#api-operativa) con la credencial de servicio y 5 segundos de espera. `createSdk` admite `operationalSessions` para sustituirlo y `readSqliteServiceToken`, que por defecto lee `ATEMPO_SQLITE_SERVICE_TOKEN`; la URL y `fetch` son los de `readSqliteApiUrl` (`API_SQLITE_URL`) y `sqliteFetch`. Sus errores llevan un `reason`:

| Código | `reason` | Causa |
| --- | --- | --- |
| `CONFIGURATION` | `SQLITE_API_URL_INVALID` | La URL falta o no es válida. |
| `CONFIGURATION` | `SQLITE_SERVICE_TOKEN_MISSING` | La credencial falta o no tiene forma de token Bearer. |
| `PERSISTENCE` | `SQLITE_API_REQUEST_FAILED` | La petición falla, se agota el tiempo o el cuerpo no es JSON. |
| `PERSISTENCE` | `SQLITE_API_RESPONSE_FAILED` | La API responde con un estado inesperado. |
| `PERSISTENCE` | `SQLITE_API_INVALID_RESPONSE` | El cuerpo tiene otra forma. |

La SDK decide el perfil web y normaliza el correo. `api-router/` llama a estas funciones y traduce el resultado a HTTP; Auth0, la verificación del token y las cookies se quedan en el router. `createSdk()` expone, además de los casos de uso, estas funciones:

- `normalizeEmail(value)` recorta los espacios y pasa el correo a minúsculas, sin validar el formato. `parseEmail` la usa y después valida.
- `findDemoWebProfile(email)` da el perfil de una cuenta de la demo cuando el directorio está en memoria. Con un directorio persistente, o si el correo no es de la demo, devuelve `undefined`.
- `findWebProfile({ email, person })` da prioridad a la ficha activa y solo resuelve los correos de ejemplo si no hay ficha y el directorio es de demo. `createSdk()` fija la disponibilidad de demo según su configuración de directorio. La función de dominio admite además `allowDemo`, pero la composición de la SDK decide ese valor. El router obtiene `person` mediante `afterAuth`, que devuelve la ficha activa o `null`; solo permite demo en el directorio aislado y comprueba también que no exista una ficha pendiente. El rol de la ficha determina el perfil web. `organization_admin` abre Administración, `student` abre el portal del alumno y `teacher` abre la entrada al panel de Electron. Sin ficha activa, la búsqueda persistente devuelve `undefined`, también para los correos de ejemplo.
- `getNewAccountWebProfile()` devuelve `admin` para la sesión provisional del alta web de una organización.

Las dos funciones `find` normalizan el correo que reciben. `src/index.ts` exporta el tipo `WebProfile` (`'admin' | 'student' | 'teacher'`).

El dominio tiene también las reglas de sesión y asistencia de la pestaña Hoy. Son funciones puras: reciben la sesión, los alumnos, los registros y la hora, y devuelven un `Result` sin leer el reloj ni guardar nada. `createSdk()` expone `openSession`, `closeSession`, `getCheckInCode`, `validateCheckInCode`, `registerArrival`, `validateAttendanceCorrection`, `correctAttendance` y `createPendingRecord`.

- **Registro de asistencia** (`attendance-record.ts`): estados `pending`, `present`, `late` y `absent`. Cada alumno de la clase empieza con un registro pendiente (`createPendingRecord`).
- **Sesión** (`class-session.ts`): estados `scheduled`, `open`, `closed` y `cancelled`. Solo se abre una sesión programada el día de la clase, con todos los alumnos pendientes. Solo se cierra una sesión abierta, y sus pendientes pasan a ausentes.
- **Código del QR** (`check-in-code.ts`). En asistencia conectada, `plannedAttendance` usa un código de seis cifras ligado al UUID y al periodo de 30 segundos del servidor. El QR identifica la sesión exacta. La entrada manual exige seleccionar la sesión y el QR la identifica. Ambos rechazan códigos vigentes que coincidan con otra lista abierta o cerrada durante el mismo periodo. La escritura comprueba la instantánea global de estados en la misma transacción que guarda la marca; si cambió, relee y revalida con un máximo de tres intentos. `codeForPeriod` y `codePeriodOf` siguen disponibles para el flujo de demostración.
- **Llegada** (`arrival.ts`): busca al alumno por su correo, recortado y en minúsculas. Es presente hasta el inicio más `lateMinutes`, ese instante incluido, y tarde después. Una llegada repetida no cambia el registro.
- **Corrección** (`attendance-correction.ts`): solo con la sesión abierta o cerrada. Un ausente no lleva hora de entrada, ni siquiera `null`. En una corrección a `present` o `late`, no enviar `checkedInAt` conserva la hora del registro y enviar `null` la deja vacía. El motivo es opcional: se guarda recortado, y vacío queda en `null`.

Los errores salen de `attendanceError` (`attendance-errors.ts`) con un `reason` estable en `AppError`, como `SESSION_NOT_OPEN` o `CHECK_IN_CODE_EXPIRED`.

`createSdk().teacherSessions` aplica las reglas del dominio sobre el estado leído mediante `TeacherSessionRepository`. Su adaptador HTTP en `src/infrastructure/sqlite-teacher-session-client.ts` usa `API_SQLITE_URL` y `ATEMPO_SQLITE_SERVICE_TOKEN`, la misma credencial configurada en `api-sqlite`. Sin esa credencial el servicio rechaza las operaciones de sesión. La escritura reúne la sesión, la hora de apertura, los registros y el recibo de una llegada nueva si se indicó un intento. Si cambia la revisión durante una escritura, la SDK vuelve a leer el estado de la misma sesión y aplica de nuevo la operación con un máximo de tres intentos.

`plannedAttendance.listStudentAttendances({ actorEmail })` limita las marcas a la identidad verificada y a los UUID de las sesiones de sus cursos matriculados. El adaptador HTTP consulta `GET /teacher-sessions/attendances/by-student?studentId=…` en `api-sqlite`. El caso de uso omite `pending`, ordena por el instante de inicio descendente y desempata por `sessionId`. Devuelve `{ sessionId, date, checkedInAt, status }` por sesión. `date` conserva la fecha civil `YYYY-MM-DD` de la clase y `checkedInAt` conserva la hora registrada o `null`.

`getTeacherAttendanceContexts` resuelve las sesiones y los alumnos activos de los cursos asignados al profesor activo de la organización. `getTeacherCourseContext` aplica el mismo alcance al curso. `listStudentPlannedSessions` devuelve las sesiones de los cursos a los que está asignado el alumno activo, con la identidad persistente y los datos del curso. Estas lecturas de planificación sirven para autorizar el panel, el fichaje y el envío de avisos en modo persistente. `listStudentCourses({ actorEmail })` exige una ficha activa de alumno y devuelve sus datos y los identificadores y nombres de los cursos de su organización en los que está matriculado, con independencia de sus sesiones; si no tiene una ficha activa de alumno, devuelve `FORBIDDEN`. El router usa esos cursos para limitar la lectura de avisos a las matrículas actuales.


En la demo aislada, la SDK usa repositorios de sesiones y avisos en memoria, separados de los datos persistentes.

`getTeacherAttendanceContexts` y `getTeacherCourseContext` resuelven la planificación accesible al docente activo. `listStudentPlannedSessions` devuelve las sesiones de los cursos del alumno activo y se usa para los avisos.

En `teacherSessions.checkIn`, el campo opcional `attemptId` asocia el intento al alumno y a la sesión donde se registra una llegada nueva. Una repetición devuelve el registro existente. `teacherSessions.getCheckInReceipt` identifica al alumno de la lista por su correo y consulta el intento en el repositorio. Acepta `sessionId` para exigir una clase concreta. Al encontrarlo devuelve el estado y las marcas de tiempo originales, incluso tras una corrección. Si falta el alumno o el recibo correspondiente, devuelve `ok(null)`.

### Modo de persistencia

`createSdk()` acepta la opción `persistence`. Si no la recibe, la lee de `ATEMPO_PERSISTENCE` con `readPersistenceMode`. Sin variable, o con `development`, la SDK conserva los dobles en memoria de las pruebas. Con `production`, exige la persistencia de directorio (`API_POSTGRESQL_URL` y `ATEMPO_ADMIN_STATE_TOKEN`) y la de sesiones y asistencias (`API_SQLITE_URL`). Si falta alguna, falla al arrancar y nombra la clave, sin mostrar su valor. Cualquier otro valor de `ATEMPO_PERSISTENCE` lanza un error.

## Invitaciones del directorio

Las invitaciones quedan diferidas a una versión posterior y no son necesarias para el primer acceso: `activateVerifiedPerson` activa la ficha pendiente sin enlace.

Las operaciones de invitación requieren el directorio persistente. Reciben `actorEmail`, el correo que verifica el router en la sesión autenticada.

- `issuePersonInvitation({ ...InvitePersonInput, actorEmail })` exige un administrador activo de la organización indicada. Guarda una ficha pendiente de alumno o profesor junto con el enlace. El correo normalizado es único en el directorio, aunque se invite desde otra organización.
- `reissuePersonInvitation({ organizationId, personId, actorEmail })` exige el mismo permiso y una ficha pendiente de esa organización, incluso si es anterior al cambio. Emite un enlace para la misma ficha e invalida el anterior. Cambiar el correo normalizado o el rol de una ficha pendiente revoca su enlace. Editar otros campos conserva el enlace.
- `redeemPersonInvitation({ token, actorEmail })` comprueba el correo del destinatario y la vigencia del enlace. Activa la misma ficha y registra el consumo en una única escritura por revisión. Conserva el identificador, la organización, el rol y las matrículas de la ficha. Ante un conflicto de revisión, la SDK vuelve a leer el estado y comprueba el token otra vez.

La emisión y la reemisión devuelven `{ person, token, expiresAt }` al servicio emisor. El token dura 48 horas y el directorio guarda su huella SHA‑256 en los metadatos internos. El canje devuelve la ficha activa. `invitePerson` prepara fichas solo en el modo demo; en el directorio persistente devuelve `CONFIGURATION` sin escribir. Para invitar con persistencia, usa `issuePersonInvitation`.

`afterAuth({ email })` devuelve la ficha del correo autenticado cuando está activa. Para una ficha pendiente, devuelve `person: null` y no escribe.

`activateVerifiedPerson({ email })` devuelve la misma forma que `afterAuth`, pero activa la ficha pendiente del correo cuando tiene exactamente un rol de profesor o alumno: la guarda con `invitationStatus: 'active'` y la devuelve. Una ficha ya activa se devuelve sin escribir; sin ficha, o con una ficha que no se puede activar, devuelve `person: null`. Es una escritura, así que el servicio que la llama debe haber verificado el correo con el proveedor de identidad. En el directorio persistente se ejecuta con `mutate`. La invitación emitida deja de poder canjearse una vez activada la ficha.

La consulta de próxima clase y el acceso del alumno a su propia asistencia exigen fichas activas. Administración conserva las fichas pendientes; las listas de asistencia persistentes del profesor solo incluyen alumnos activos asignados al curso.

## Avisos de retraso y ausencia

`createSdk()` expone tres casos de uso. Reciben los alumnos, el correo verificado de quien llama y datos de la clase. Para leer los avisos del alumno bastan el identificador y el nombre del curso; el envío recibe también sus horarios y el correo del profesor.

El router inyecta repositorios independientes en memoria para los avisos y sesiones de la demo. Sus datos desaparecen al reiniciar el router y no se comparten entre instancias; no se mezclan con los registros históricos de SQLite. Los adaptadores SQLite de la SDK siguen disponibles para otros usos autorizados.

- `submitNotice` identifica al alumno por ese correo, aplica las reglas y guarda el aviso. Recibe además `today` y `createdAt`, y devuelve `{ notice, created }`.
- `listStudentNotices` devuelve solo los avisos del alumno de ese correo. La opción `courses` permite asociar cada aviso con el nombre de su curso; cuando ya no está disponible, usa «Curso no disponible».
- `listCourseNotices` devuelve los avisos de la clase solo si el correo es `teacherEmail`; con otro, `FORBIDDEN`.

Si el correo no corresponde a ningún alumno de la lista recibida, los dos primeros devuelven `STUDENT_NOT_ENROLLED`. En el router con directorio persistente, el envío exige una única sesión programada en la fecha para un curso de la matrícula; la lectura filtra los avisos por los cursos de la matrícula actual, incluso si ya no tienen sesiones. Sin cursos matriculados, la lectura devuelve una lista vacía. Las respuestas añaden `courseName` y `studentName` a cada aviso.

Las reglas están en `src/domain/class-notice.ts`. La fecha es de hoy o posterior. Por defecto y en la composición de demo se rechazan los fines de semana. La composición con directorio persistente permite también sábado y domingo; la SDK no comprueba por sí sola la planificación y el llamador debe autorizarla. En el router, el envío exige la sesión programada única de la matrícula descrita arriba. Un retraso lleva una hora estrictamente entre `startsAt` y `endsAt`; una ausencia va sin hora. El motivo se recorta, admite hasta 500 caracteres y, vacío, queda en `null`. Reenviar el mismo `id` con el mismo contenido devuelve el aviso guardado, mientras los datos sigan cumpliendo las reglas.

| `reason` | Categoría | Caso |
| --- | --- | --- |
| `NOTICE_DATE_PAST` | `VALIDATION` | Fecha anterior a hoy |
| `NOTICE_NO_CLASS_THAT_DAY` | `VALIDATION` | Sábado o domingo cuando la composición no admite fines de semana |
| `NOTICE_ARRIVAL_REQUIRED` | `VALIDATION` | Retraso sin hora |
| `NOTICE_ARRIVAL_OUT_OF_CLASS` | `VALIDATION` | Hora fuera del horario de la clase |
| `NOTICE_ARRIVAL_NOT_ALLOWED` | `VALIDATION` | Ausencia con hora |
| `NOTICE_REASON_TOO_LONG` | `VALIDATION` | Motivo de más de 500 caracteres |
| `NOTICE_ID_TAKEN` | `CONFLICT` | El `id` ya se usó con otros datos |

El puerto es `ClassNoticeRepository` (`add`, `listByCourse`, `listByStudent`), que `createSdk` permite sustituir con `classNoticeRepository`. Su adaptador, `src/infrastructure/sqlite-notice-client.ts`, llama a `api-sqlite` con `API_SQLITE_URL` y envía como Bearer la credencial de servicio `ATEMPO_SQLITE_SERVICE_TOKEN`, que se lee con `readSqliteServiceToken`. Sin URL válida o sin credencial no hace la petición y devuelve `CONFIGURATION`. Un `401`, otro fallo del servicio o una respuesta inválida devuelven `PERSISTENCE`.

## Comprobaciones locales

Desde `sdk/`:

```sh
pnpm install
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

## Docker Compose

Desde la raíz del repositorio, tras `docker compose run --rm setup`, las comprobaciones van en el volumen Linux del paquete:

```sh
docker compose run --rm sdk pnpm typecheck
docker compose run --rm sdk pnpm lint
docker compose run --rm sdk pnpm test
docker compose run --rm sdk pnpm build
```

Si `setup` aún no ha instalado `sdk/`, basta con `docker compose run --rm sdk pnpm install --frozen-lockfile` (y `pnpm build` si hace falta). El servicio `sdk` monta el repositorio en `/work` y el volumen `sdk-node-modules` en `sdk/node_modules`. Si instalaste dependencias en el host, borra `sdk/node_modules/` local antes del primer `setup` en Docker para que el volumen no herede permisos de Windows.

La integración de reservas usa PostgreSQL y SQLite reales y reinicia SQLite conservando su volumen de prueba. Desde la raíz, crea una red Docker dedicada y vacía, prepara los volúmenes de dependencias de `api-postgresql`, `sdk` y `api-sqlite` y ejecuta con Node 24:

```sh
ATEMPO_RESERVATION_NETWORK=<red-dedicada> \
ATEMPO_RESERVATION_PG_DEPS=<proyecto-con-dependencias-postgresql> \
ATEMPO_RESERVATION_SDK_DEPS=<proyecto-con-dependencias-sdk-y-sqlite> \
node scripts/test-reservation-restart.mjs
```

El script crea un proyecto Compose exclusivo, sin publicar puertos, y elimina sus contenedores y volumen de datos al terminar. La red y los volúmenes de dependencias indicados se conservan.

### Fronteras entre capas

```sh
docker compose run --rm sdk pnpm exec depcruise --config .dependency-cruiser.cjs src
```

El comando comprueba los ciclos y los imports de producción, incluidos los de tipo. Usa el [mapa de capas del SDK](../docs/ARCHITECTURE.md#verificación-de-fronteras) y se ejecuta en `Code: check` cuando la PR cambia el SDK.
