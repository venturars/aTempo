# atempo-sdk

Lógica de negocio de aTempo en las capas shared, dominio, aplicación, infraestructura y composición. `api-router/` la instala mediante `file:../sdk` y expone sus casos de uso por HTTP.

El directorio modela `PersonRecord` con `organization_id` e `invitation_status` y agrupa persona y roles en `OrganizationPerson`. El directorio incluye los cursos y las matrículas de los clientes del contrato operativo. La planificación añade sus cursos con profesor y alumnos asignados y sesiones por curso. `AssignedCourseCount` cuenta los dos tipos de asignación al comprobar la baja de un profesor. Tipos de dominio en `src/domain/`: `Uuid`, `DateOnly` (`scalars.ts`); `Email` (`email.ts`); `WebProfile` (`web-profile.ts`); `TaxId`, `IdentificationDocument`, `ContractAddress` (`identifier.ts`, `contract-address.ts`); `NonEmptyText`, `Phone` (`text.ts`). Los casos de uso parsean en el borde.

El router inyecta el puerto `AdminDirectoryStore` en `createSdk`. Su adaptador HTTP recupera el directorio desde `api-postgresql` y confirma cada mutación mediante una revisión. La SDK reintenta los conflictos sobre el último estado. Las pruebas pueden instanciar `createSdk` con los repositorios en memoria.

`getNextScheduledSession({ actorEmail, date, time })` lee en una misma revisión el perfil de alumno, sus matrículas y las sesiones programadas de sus cursos en la organización. `actorEmail` es el correo verificado por el servidor, `date` es la fecha civil (`YYYY-MM-DD`) y `time` es el minuto civil (`HH:mm`). Elige la primera sesión que empieza después de ese minuto y desempata por ID de curso y después por ID de sesión. Devuelve `{ date, startsAt, courseName }` o `null` si el alumno carece de matrícula o de sesiones futuras. Una identidad sin perfil de alumno recibe `FORBIDDEN`.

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
- **Código del QR** (`check-in-code.ts`): periodos de 30 segundos alineados con el reloj y FNV-1a de `ATEMPO-CLASE-1109:<periodo>`, con 6 cifras. Vale el código del periodo actual y el del anterior; uno más antiguo de la misma apertura ha caducado, y cualquier otro no es válido. `codeForPeriod` y `codePeriodOf` también se exportan desde `src/index.ts`.
- **Llegada** (`arrival.ts`): busca al alumno por su correo, recortado y en minúsculas. Es presente hasta el inicio más `lateMinutes`, ese instante incluido, y tarde después. Una llegada repetida no cambia el registro.
- **Corrección** (`attendance-correction.ts`): solo con la sesión abierta o cerrada. Un ausente no lleva hora de entrada, ni siquiera `null`. En una corrección a `present` o `late`, no enviar `checkedInAt` conserva la hora del registro y enviar `null` la deja vacía. El motivo es opcional: se guarda recortado, y vacío queda en `null`.

Los errores salen de `attendanceError` (`attendance-errors.ts`) con un `reason` estable en `AppError`, como `SESSION_NOT_OPEN` o `CHECK_IN_CODE_EXPIRED`.

`createSdk().teacherSessions` aplica las reglas del dominio sobre el estado leído mediante `TeacherSessionRepository`. En el router, la SDK de asistencia de ejemplo usa repositorios separados en memoria para sesiones y avisos: no lee ni modifica históricos, pierde su estado al reiniciar y no lo comparte entre instancias. Para la asistencia persistente, el adaptador HTTP `src/infrastructure/sqlite-teacher-session-client.ts` usa `API_SQLITE_URL`. La escritura reúne la sesión, la hora de apertura y los registros. Si cambia la revisión durante una escritura, la SDK vuelve a leer el estado y aplica de nuevo la operación con un máximo de tres intentos.

`getTeacherAttendanceContexts` resuelve las sesiones y los alumnos activos de los cursos asignados al profesor activo de la organización. `getTeacherCourseContext` aplica el mismo alcance al curso. `listStudentPlannedSessions` devuelve las sesiones de los cursos a los que está asignado el alumno activo, con la identidad persistente y los datos del curso. Estas lecturas de planificación sirven para autorizar el panel, el fichaje y el envío de avisos en modo persistente. `listStudentCourses({ actorEmail })` exige una ficha activa de alumno y devuelve sus datos y los identificadores y nombres de los cursos de su organización en los que está matriculado, con independencia de sus sesiones; si no tiene una ficha activa de alumno, devuelve `FORBIDDEN`. El router usa esos cursos para limitar la lectura de avisos a las matrículas actuales. Al convertir las horas civiles de una sesión para el panel, `getTeacherAttendanceContexts` usa `Europe/Madrid` y su desfase en la fecha programada. Rechaza una hora inexistente por el cambio al horario de verano y elige la primera ocurrencia de una hora repetida al volver al horario de invierno.

`teacherSessions.listStudentAttendances({ email, students })` busca el correo verificado en la lista recibida con la misma normalización que el check-in. Si no encuentra al alumno, devuelve `STUDENT_NOT_ENROLLED`. Para el alumno encontrado, llama a `TeacherSessionRepository.listAttendancesForStudent({ studentId })`. El adaptador HTTP consulta `GET /teacher-sessions/attendances/by-student?studentId=…` en `api-sqlite` y valida la lista. El caso de uso omite `pending`, ordena por el instante de inicio descendente y desempata por `sessionId`. Devuelve `{ sessionId, date, checkedInAt, status }` por sesión. `date` conserva la fecha `YYYY-MM-DD` del `startsAt` guardado y `checkedInAt` conserva la hora registrada o `null`.

En `teacherSessions.checkIn`, el campo opcional `attemptId` asocia el intento al alumno y a la sesión donde se registra una llegada nueva. Una repetición devuelve el registro existente. `teacherSessions.getCheckInReceipt` identifica al alumno de la lista por su correo y consulta el intento en el repositorio. Acepta `sessionId` para exigir una clase concreta. Al encontrarlo devuelve el estado y las marcas de tiempo originales, incluso tras una corrección. Si falta el alumno o el recibo correspondiente, devuelve `ok(null)`.

### Modo de persistencia

`createSdk()` acepta la opción `persistence`. Si no la recibe, la lee de `ATEMPO_PERSISTENCE` con `readPersistenceMode`. Sin variable, o con `development`, la SDK conserva los dobles en memoria de las pruebas. Con `production`, exige la persistencia de directorio (`API_POSTGRESQL_URL` y `ATEMPO_ADMIN_STATE_TOKEN`) y la de sesiones y asistencias (`API_SQLITE_URL`). Si falta alguna, falla al arrancar y nombra la clave, sin mostrar su valor. Cualquier otro valor de `ATEMPO_PERSISTENCE` lanza un error.

## Invitaciones del directorio

Las operaciones de invitación requieren el directorio persistente. Reciben `actorEmail`, el correo que verifica el router en la sesión autenticada.

- `issuePersonInvitation({ ...InvitePersonInput, actorEmail })` exige un administrador activo de la organización indicada. Guarda una ficha pendiente de alumno o profesor junto con el enlace. El correo normalizado es único en el directorio, aunque se invite desde otra organización.
- `reissuePersonInvitation({ organizationId, personId, actorEmail })` exige el mismo permiso y una ficha pendiente de esa organización, incluso si es anterior al cambio. Emite un enlace para la misma ficha e invalida el anterior. Cambiar el correo normalizado o el rol de una ficha pendiente revoca su enlace. Editar otros campos conserva el enlace.
- `redeemPersonInvitation({ token, actorEmail })` comprueba el correo del destinatario y la vigencia del enlace. Activa la misma ficha y registra el consumo en una única escritura por revisión. Conserva el identificador, la organización, el rol y las matrículas de la ficha. Ante un conflicto de revisión, la SDK vuelve a leer el estado y comprueba el token otra vez.

La emisión y la reemisión devuelven `{ person, token, expiresAt }` al servicio emisor. El token dura 48 horas y el directorio guarda su huella SHA‑256 en los metadatos internos. El canje devuelve la ficha activa. `invitePerson` prepara fichas solo en modo demo. En el directorio persistente devuelve `CONFIGURATION` sin escribir. Para invitar con persistencia, usa `issuePersonInvitation`.

Al pasar `reserveDelivery: true` a la emisión o la reemisión, la SDK guarda el intento junto con la ficha y la huella y devuelve `deliveryAttempt: { id, reservedUntil }` al emisor. La reserva dura 60 segundos. El emisor llama al transporte después de confirmar esa escritura y fuera del reintento por revisión de la SDK. Mientras haya una reserva vigente, otra solicitud recibe `CONFLICT`. Si el proveedor aceptó el envío, la reemisión con reserva queda disponible desde el instante en que vence el enlace. La revisión que confirma la reserva sustituye la huella y conserva la misma ficha y sus matrículas.

`completePersonInvitationDelivery({ organizationId, personId, actorEmail, attemptId, status })` exige el mismo permiso y registra `sent` o `failed` en el intento vigente de la ficha pendiente. Repetir el mismo resultado devuelve la ficha sin otra escritura. Si otra emisión sustituyó el intento, el primer resultado fue distinto o la ficha se activó, borró o invalidó, devuelve `ok(null)` y conserva el estado vigente.

`listPeople` y `patchPerson` con `includeInvitationDelivery: true` proyectan `invitationDeliveryStatus` en fichas pendientes del directorio persistente. La ausencia de intento proyecta `unsent` y una reserva vencida proyecta `failed`. Si la ficha pendiente tiene un enlace asociado, `invitationExpired` indica su caducidad independientemente del resultado de envío. La activación y la demo omiten ambos campos.

`afterAuth({ email })` devuelve la ficha del correo autenticado cuando está activa. Para una ficha pendiente, devuelve `person: null`. La consulta de próxima clase y el acceso del alumno a su propia asistencia exigen fichas activas. Administración conserva las fichas pendientes para gestionar su invitación; las listas de asistencia persistentes del profesor solo incluyen alumnos activos asignados al curso.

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

### Fronteras entre capas

```sh
docker compose run --rm sdk pnpm exec depcruise --config .dependency-cruiser.cjs src
```

El comando comprueba los ciclos y los imports de producción, incluidos los de tipo. Usa el [mapa de capas del SDK](../docs/ARCHITECTURE.md#verificación-de-fronteras) y se ejecuta en `Code: check` cuando la PR cambia el SDK.
