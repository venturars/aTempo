# atempo-sdk

Lógica de negocio de aTempo (capas shared, dominio, aplicación, infraestructura mock y composición). No es un servicio HTTP: lo consume `api-router/` mediante `file:../sdk`.

El dominio sigue `postgres/init/01_schema.sql`: `PersonRecord` (tabla `person`, con `organization_id` e `invitation_status`), roles en `person_role` (repositorio mock en mapa aparte) y `OrganizationPerson` como agregado expuesto por los casos de uso. También `course` y matrículas `person_course` en memoria (`InMemoryCourseRepository`): alta mínima de curso, listar cursos de la organización, leer un curso, matricular, desmatricular, listar personas del curso, listar alumnos (rol `student`) y `AssignedCourseCount` real para bloquear borrar o cambiar rol de profesor con asignaciones. Tipos de dominio en `src/domain/`: `Uuid`, `DateOnly` (`scalars.ts`); `Email` (`email.ts`); `WebProfile` (`web-profile.ts`); `TaxId`, `IdentificationDocument`, `ContractAddress` (`identifier.ts`, `contract-address.ts`); `NonEmptyText`, `Phone` (`text.ts`). Los casos de uso parsean en el borde.

`createCourse` y `modifyCourse` pueden guardar el curso y un conjunto de matrículas en una sola operación de `InMemoryCourseRepository`. Los casos de uso validan que sus integrantes pertenezcan a la organización, tengan el rol apropiado y que se elija como máximo a un profesor.

`createSdk()` expone `listScheduledSessions`, `createScheduledSession`, `createScheduledSessionBatch`, `modifyScheduledSession` y `removeScheduledSession` para la programación de cada curso. El repositorio en memoria guarda las sesiones junto con los cursos y las matrículas, y las elimina al borrar el curso. Un lote omite las fechas que ya tienen una sesión del curso con las mismas horas. Los datos se conservan mientras vive la instancia del router.

La SDK decide el perfil web y normaliza el correo. `api-router/` llama a estas funciones y traduce el resultado a HTTP; Auth0, la verificación del token y las cookies se quedan en el router. `createSdk()` expone, además de los casos de uso, cuatro funciones puras sin dependencias:

- `normalizeEmail(value)` recorta los espacios y pasa el correo a minúsculas, sin validar el formato. `parseEmail` la usa y después valida.
- `findDemoWebProfile(email)` da el perfil de una cuenta de la demo, o `undefined` si el correo no es de la demo.
- `findWebProfile({ email, person })` da el perfil de la demo y, fuera de ella, `admin` si `person` tiene el rol `organization_admin`; si no, `undefined`.
- `getNewAccountWebProfile()` da el perfil de quien se da de alta desde la web: `admin`.

Las dos funciones `find` normalizan el correo que reciben. `src/index.ts` exporta el tipo `WebProfile` (`'admin' | 'student'`).

El dominio tiene también las reglas de sesión y asistencia de la pestaña Hoy. Son funciones puras: reciben la sesión, los alumnos, los registros y la hora, y devuelven un `Result` sin leer el reloj ni guardar nada. `createSdk()` expone `openSession`, `closeSession`, `getCheckInCode`, `validateCheckInCode`, `registerArrival`, `validateAttendanceCorrection`, `correctAttendance` y `createPendingRecord`.

- **Registro de asistencia** (`attendance-record.ts`): estados `pending`, `present`, `late` y `absent`. Cada alumno de la clase empieza con un registro pendiente (`createPendingRecord`).
- **Sesión** (`class-session.ts`): estados `scheduled`, `open`, `closed` y `cancelled`. Solo se abre una sesión programada el día de la clase, con todos los alumnos pendientes. Solo se cierra una sesión abierta, y sus pendientes pasan a ausentes.
- **Código del QR** (`check-in-code.ts`): periodos de 30 segundos alineados con el reloj y FNV-1a de `ATEMPO-CLASE-1109:<periodo>`, con 6 cifras. Vale el código del periodo actual y el del anterior; uno más antiguo de la misma apertura ha caducado, y cualquier otro no es válido. `codeForPeriod` y `codePeriodOf` también se exportan desde `src/index.ts`.
- **Llegada** (`arrival.ts`): busca al alumno por su correo, recortado y en minúsculas. Es presente hasta el inicio más `lateMinutes`, ese instante incluido, y tarde después. Una llegada repetida no cambia el registro.
- **Corrección** (`attendance-correction.ts`): solo con la sesión abierta o cerrada. Un ausente no lleva hora de entrada, ni siquiera `null`. En una corrección a `present` o `late`, no enviar `checkedInAt` conserva la hora del registro y enviar `null` la deja vacía. El motivo es opcional: se guarda recortado, y vacío queda en `null`.

Los errores salen de `attendanceError` (`attendance-errors.ts`) con un `reason` estable en `AppError`, como `SESSION_NOT_OPEN` o `CHECK_IN_CODE_EXPIRED`.

`createSdk().teacherSessions` aplica las reglas del dominio sobre el estado leído mediante `TeacherSessionRepository`. Su adaptador HTTP en `src/infrastructure/sqlite-teacher-session-client.ts` usa `API_SQLITE_URL`. La escritura reúne la sesión, la hora de apertura y los registros. Si cambia la revisión durante una escritura, la SDK vuelve a leer el estado y aplica de nuevo la operación con un máximo de tres intentos.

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

Desde la raíz del repositorio, tras `docker compose run --rm setup`:

```sh
docker compose run --rm sdk pnpm test
```

Sustituye `test` por `typecheck`, `lint` o `build`. El servicio `sdk` monta el repositorio en `/work` y el volumen `sdk-node-modules` en `sdk/node_modules`. Si instalaste dependencias en el host, borra `sdk/node_modules/` local antes del primer `setup` en Docker para que el volumen no herede permisos de Windows.

### Fronteras entre capas

```sh
docker compose run --rm sdk pnpm exec depcruise --config .dependency-cruiser.cjs src
```

El comando comprueba los ciclos y los imports de producción, incluidos los de tipo. Usa el [mapa de capas del SDK](../docs/ARCHITECTURE.md#verificación-de-fronteras) y se ejecuta en `Code: check` cuando la PR cambia el SDK.
