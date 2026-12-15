# sqlite

SDK Python de aTempo (`atempo-data-access-sqlite`, se importa como `data_access_sqlite`). Paquete librería dentro de `data-access/`. Tipos de `session` y `attendance`, lecturas, escrituras y reglas de SQLite operativo. Incluye la persistencia de las sesiones del panel HTTP y de los avisos de los alumnos. No es un servicio HTTP.

El flujo del panel pasa de `atempo-sdk` a `api-sqlite` y de ahí a este paquete, que abre el fichero SQLite.

Las funciones públicas reciben y devuelven un objeto (RORO). Las queries viven en `data_access_sqlite/sqlite/queries/`. El pool y los ejecutores viven en `data_access_sqlite/sqlite/`. Los casos de uso validan parámetros, aplican reglas, persisten y sanean la respuesta. Un fallo de tipo o de regla lanza un error del catálogo (`ValidationError`, `NotFoundError`, `ConflictError`, `ConfigurationError` o `PersistenceError`). El campo `id` identifica el caso (`attendance.taken`, `session.end_at.order`). El campo `kind` es `VALIDATION`, `NOT_FOUND`, `CONFLICT`, `CONFIGURATION` o `PERSISTENCE`. Se busca en el catálogo de `data_access_sqlite/shared/errors.py`. Las clases vienen de `atempo_errors` (`errors/python/`), y `shared/errors.py` crea `build_error` y `fail` con su `create_error_factory`. El paquete lanza con `fail(label, reason)`. Un UNIQUE o un FOREIGN KEY de SQLite reutiliza el mismo `id` que el find; cualquier otro error de SQLite (un CHECK, `no such table`) es `sqlite.unmapped`.

## Contratos

`Session`, `SessionCreate` y `Attendance` son modelos Pydantic en `data_access_sqlite/shared/types/`. Heredan de `Contract`, que les da `strict=True` y `frozen=True`; cada uno pone su entidad en `title`. Un modelo no convierte tipos (`"1"` no vale como entero) y no se puede modificar una vez validado. Cada campo pasa por un `assert_*` de `shared/validation/` antes de que Pydantic lo compruebe, así que un campo inválido lanza el error del catálogo (`session.course_id debe ser un uuid`). Las reglas entre campos (`end_at > start_at`, `closed_at` según el estado, el fichaje según el estado de asistencia) van en el modelo. La ventana del fichaje dentro de la sesión necesita la sesión guardada: la comprueba el caso de uso con `assert_checked_in_at_in_session`. Se valida con `validate_model(SessionCreate, datos)` y no con `model_validate` directamente: `validate_model` convierte cualquier error de Pydantic que se escape en un `ValidationError` del catálogo con el reason `format`, así que hacia fuera solo salen errores del catálogo.

Las funciones reciben un dict y devuelven modelos dentro del objeto RORO: `add_session({"session": {...}})["session"].status`. Para JSON, `model_dump(mode="json")`. Los envoltorios (`AddSessionInput`, `AddSessionOutput`…) son `TypedDict`.

`retrieve_session_with_attendances({"id": …})` está en la raíz pública del paquete. Lee la sesión y sus fichajes en una misma transacción diferida y devuelve `{"session": None, "attendances": []}` cuando falta la sesión.

## Sesiones del panel

`data_access_sqlite.teacher_sessions` expone `find_teacher_session`, `find_first_open_teacher_session`, `list_teacher_session_attendances` y `save_teacher_session`. Usa el mismo pool y crea la tabla `teacher_sessions` al primer acceso. Cada fila guarda la revisión y los datos de una sesión del contrato HTTP, incluidos la apertura y los registros de asistencia. La escritura comprueba la revisión en una sola transacción. Las tablas `session` y `attendance` de `sqlite/schema.sql` siguen describiendo el modelo operativo.

`list_teacher_session_attendances({"student_id": …})` compara el identificador íntegro con el `studentId` de los registros guardados en `teacher_sessions`. Devuelve hasta una marca por sesión con `session_id`, `starts_at`, `checked_in_at` y `status`.

El primer guardado con recibo crea `check_in_receipts`. La clave primaria combina `student_id` y `attempt_id`. Cada fila conserva el estado y las marcas de tiempo de la llegada. Su clave externa `session_id` referencia `teacher_sessions(id)` con `ON DELETE CASCADE`. La escritura confirma la revisión de la sesión y el recibo en la misma transacción. `find_check_in_receipt` consulta por alumno e intento y admite filtrar por sesión. Devuelve `None` si falta la fila o si una base anterior todavía carece de la tabla. La consulta es de solo lectura.

## Avisos de los alumnos

`data_access_sqlite.student_notices` expone `add_student_notice`, `list_student_notices_by_course` y `list_student_notices_by_student`. Usa el mismo pool y crea la tabla `student_notices` al primer acceso. `sqlite/schema.sql` describe solo el modelo operativo.

La tabla tiene `id` (clave primaria), `course_id`, `student_id`, `kind`, `date`, `arrival_time`, `reason` y `created_at`. Sus `CHECK` admiten `late` o `absence` y exigen hora de llegada solo en un retraso. Guarda identificadores; los nombres del alumno y de la clase los resuelve la SDK al leer.

`add_student_notice` inserta el aviso si el `id` es nuevo y devuelve el aviso guardado con `created`. Con un `id` repetido conserva el original y devuelve `created: False`. Las dos lecturas ordenan por `date` descendente y después por `created_at` descendente. Las reglas de negocio del aviso están en la SDK. El paquete no ofrece edición ni borrado de avisos.

## Instalar y probar

Con [uv](https://docs.astral.sh/uv/) 0.12.15, desde `data-access/sqlite/`:

```sh
uv sync --locked
uv run python -m unittest discover -s tests -v
```

`uv sync --locked` crea `.venv`, instala las versiones de `uv.lock` e instala `atempo-errors` como editable desde `../../errors/python` (`[tool.uv.sources]` en `pyproject.toml`): un cambio en `errors/python/` se ve sin reinstalar. Los mismos comandos sirven en Windows PowerShell y en macOS/Linux.

Las pruebas del modelo cargan `sqlite/schema.sql` en memoria. `test_operational_schema.py` usa bases en disco para comprobar la inicialización repetida, la coexistencia con las sesiones y los recibos del panel y la lectura compuesta con un escritor concurrente. PostgreSQL no tiene que estar en marcha. `query()` abre un `BEGIN` diferido; `with_transaction` usa `BEGIN IMMEDIATE` para las escrituras que comprueban y luego insertan. `find_session_exists` y `find_attendance_available` reciben esa `tx`. Una `query()` o un `with_transaction` que se llaman dentro de `with_transaction` usan la conexión de esa transacción en lugar de abrir otra. Una URL en memoria (`sqlite://`, `sqlite+pysqlite://`, `sqlite:///:memory:` o una URI con `mode=memory`) da una sola base compartida por todos los hilos, que la usan de uno en uno; es para pruebas. `update_session` y `update_attendance` hacen un UPDATE: si la fila no existe, devuelven `None`. Si al objeto de entrada le falta su clave (`{"session": …}`), el caso de uso lanza `ValidationError`.

`remove_session` borra primero las asistencias de la sesión y después la propia sesión en una sola transacción. En las conexiones con claves foráneas activadas, como las que abre el paquete, la clave foránea de `attendance.session_id` impide borrar directamente la fila de `session` mientras haya asistencias vinculadas a ella.

El analizador de tipos (basedpyright) usa este `.venv`. Si Cursor sigue marcando `sqlalchemy` como no resuelto, elige el intérprete `data-access/sqlite/.venv` o recarga la ventana.

Antes de un INSERT o UPDATE, el paquete comprueba las reglas. Si fallan, no escribe. El CHECK de SQLite se queda: solo acepta el ISO UTC con milisegundos, y en asistencia exige fichaje con `present` y `present_late` y lo prohíbe en `absent` y `notified_absence`. Un UNIQUE o un FOREIGN KEY de SQLite se traduce al mismo `id` de error. Cualquier otro error que lanza SQLite (un CHECK, `database is locked`, `no such table`) es `sqlite.unmapped`, con el error de SQLAlchemy como causa. Un UUID o una fecha con un salto de línea al final no son válidos. `query` no forma parte de la API pública.

Una `SQLITE_DATABASE_URL` que no se puede leer o que no es de SQLite produce un `ConfigurationError`. Si SQLAlchemy no puede resolver el driver de la URL, tanto en memoria como en disco, el paquete lanza un `ConfigurationError` con el código `sqlite.SQLITE_DATABASE_URL.invalid_url` y conserva la excepción original como causa. Si el nombre del driver no existe, la causa es `NoSuchModuleError`. Si el nombre corresponde a un módulo auxiliar como `dml` que carece del atributo `dialect`, la causa es `AttributeError`. Una URL de SQLite con más de un separador `+` en el esquema, como `sqlite+pysqlite+typo://`, produce ese mismo código en memoria y en disco: el paquete la rechaza antes de cargar el dialecto y el error no lleva causa. Si la URL es válida pero SQLite no puede abrir el fichero, el paquete lanza un `PersistenceError` con el código `sqlite.unmapped`.

`start_at`, `end_at`, `closed_at` y `checked_in_at` entran con `Z` o un desfase y se guardan en ISO UTC (`2026-09-01T08:00:00.000Z`). Los UUID se guardan en minúsculas. `present` y `present_late` llevan `check_in_method` y `checked_in_at` dentro de la ventana de la sesión; `absent` y `notified_absence` van sin fichaje. No se comprueba la matrícula: `course_id` y `student_id` apuntan al core sin FK. `closed_at` solo va con el estado `closed`. Un remove de sesión borra las filas de `attendance` en la misma transacción. Un INSERT o UPDATE de sesión o asistencia lee la fila en el mismo `RETURNING`. Las filas que salen de SQLite pasan por `session_from_row` y `attendance_from_row` (`data_access_sqlite/sqlite/rows/`), que solo comprueban la forma y crean el modelo con `model_construct`, sin validarlo: una fila guardada que la entrada no aceptaría (un id que no es uuid, una fecha como `2026-02-30`, un entero negativo) no rompe el listado entero y sale tal como está guardada.

## Conexión

La conexión usa `SQLITE_DATABASE_URL`. Si la URL empieza por `libsql://` o `https://`, el paquete habla con Turso por HTTP y necesita `TURSO_AUTH_TOKEN` en el entorno; `http://` no se reconoce como Turso. Al abrir un flujo nuevo, el paquete envía `PRAGMA foreign_keys=ON` antes de la primera sentencia, de modo que las claves externas se aplican en cada conexión remota; sin ese token lanza un `ConfigurationError` con el código `sqlite.TURSO_AUTH_TOKEN.missing_env`. El token no entra en la URL ni en los mensajes de error. `check()` lee el catálogo principal de SQLite y devuelve `{ "ok": True }` si la lectura tiene éxito, también cuando el catálogo está vacío. La comprobación conserva las tablas y filas existentes.

Para preparar la base de Flask en local, activa su entorno virtual y configura `SQLITE_DATABASE_URL` para usar la misma base en disco que Flask. Ejecuta desde `api-sqlite/`.

```sh
python -m data_access_sqlite.sqlite.bootstrap ../sqlite/schema.sql
```

El comando aplica `sqlite/schema.sql` en una transacción de escritura y verifica la creación de `session` y `attendance`. Conserva las tablas y filas existentes, incluidas las del panel. Si falla al aplicar el esquema, revierte la transacción y termina con un código distinto de cero. Compose ejecuta este paso con `api-sqlite-init`.
