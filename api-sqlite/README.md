# api-sqlite

Servicio Flask que valida las peticiones de persistencia de la SDK y de los consumidores de la API operativa. Delega el health, las sesiones del panel y las operaciones sobre sesiones y fichajes en `data-access/sqlite/`. Su base es independiente de `desktop/atempo.sqlite` y de `sqlite/data/operational.sqlite`.

## Requisitos e instalación

Usa Python 3.11 o superior. `atempo-data-access-sqlite` y `atempo-errors` no están en PyPI: desde esta carpeta, crea un entorno virtual e instala en una sola orden `../errors/python`, `../data-access/sqlite` y este paquete, los tres editables. `pip install -e .` solo no encuentra `atempo-data-access-sqlite`.

### Windows PowerShell

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ../errors/python -e ../data-access/sqlite -e .
```

### macOS/Linux

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -e ../errors/python -e ../data-access/sqlite -e .
```

Las dependencias de Flask, Flasgger y Pydantic están fijadas en `pyproject.toml`, que además pide `atempo-data-access-sqlite`; este trae `atempo-errors` y SQLAlchemy.

## Docker Compose

Desde la raíz, ejecuta `docker compose run --rm setup` para instalar `errors/python`, `data-access/sqlite` y este paquete en un entorno virtual Linux y luego `docker compose up api-sqlite`. Compose arranca el servicio también como dependencia de `api-router`. Publica el puerto en <http://127.0.0.1:3002>. La SDK lo alcanza por la red de Compose en `http://api-sqlite:3002`. Compose espera a que `api-sqlite-init` termine correctamente antes de iniciar Flask. Ambos comparten `SQLITE_DATABASE_URL`, el volumen `api-sqlite-data` y el entorno virtual Linux de `api-sqlite-venv`. El inicializador lee `sqlite/schema.sql` desde un montaje de solo lectura y crea las tablas operativas que falten. Las tablas y filas que ya existen, incluidas las sesiones y los recibos del panel, se conservan al repetir la inicialización.

El servicio monta `data-access/sqlite/` y `errors/python/` como editables. Ejecuta las pruebas desde la raíz con `docker compose run --rm api-sqlite /work/api-sqlite/.venv/bin/python -m unittest discover -s tests -v`.

En el Compose de producción (`docker-compose.production.yml`) no hay volumen local: el servicio recibe `SQLITE_DATABASE_URL` con `libsql://` y `TURSO_AUTH_TOKEN` desde `.env.production`, y la base es Turso. Esta base es independiente de la SQLite de Electron.

## Arranque y configuración

El servidor local escucha en `127.0.0.1:3002`. Configura `PORT` para cambiar el puerto. `SQLITE_DATABASE_URL` es obligatoria y no tiene valor por defecto: `data-access/sqlite` la lee al abrir la conexión para el health, las rutas de sesiones o las de avisos. Si falta, la API responde `503`. Para arrancar en local, activa el entorno y defínela antes, desde `api-sqlite/`; esa base es independiente de la de Electron. Compose ya la define.

Antes de arrancar, el inicializador crea las tablas operativas que falten. Requiere una base en disco para compartirla con Flask. Arranca el servidor solo si la inicialización termina correctamente.

`SQLITE_DATABASE_URL` admite dos formas. Con `sqlite:///...` usa un fichero local, como en desarrollo. Con `libsql://<host>` (o `https://`) usa Turso por HTTP, y entonces `TURSO_AUTH_TOKEN` es obligatorio; `http://` no se admite como Turso: si falta, la API responde `503` con cuerpo `{"error": "database unavailable"}`, y el log registra el código `sqlite.TURSO_AUTH_TOKEN.missing_env`, sin mostrar el valor. Ese token va en el entorno, nunca en la URL. No existe una clave `TURSO_DATABASE_URL`.

Windows PowerShell:

```powershell
$env:SQLITE_DATABASE_URL = "sqlite:///./api-sqlite.sqlite"
python -m data_access_sqlite.sqlite.bootstrap ../sqlite/schema.sql
if ($LASTEXITCODE -eq 0) { python -m api_sqlite }
```

macOS/Linux:

```sh
export SQLITE_DATABASE_URL=sqlite:///./api-sqlite.sqlite
python -m data_access_sqlite.sqlite.bootstrap ../sqlite/schema.sql && python -m api_sqlite
```

Para habilitar las sesiones del panel, la API operativa y las [rutas de avisos](#avisos-de-los-alumnos), define `ATEMPO_SQLITE_SERVICE_TOKEN` en el entorno que inicia Flask o Compose. La credencial se configura por despliegue y carece de valor predeterminado. `api-router` es un servidor llamante: con la misma credencial consulta `GET /sessions` y `GET /sessions/{id}` para el [Resumen de la organización](../api-router/README.md#resumen-de-la-organización), y guarda y lee los avisos de los alumnos. Si falta en el entorno y en el `.env`, `pnpm run atempo` genera una local y Compose la entrega a los dos servicios. Para probar en local, usa una credencial y datos de prueba.

## Pruebas

Con el entorno virtual activado, ejecuta las pruebas estándar de Python desde `api-sqlite/`:

```sh
python -m unittest discover -s tests -v
```

Las pruebas de `GET /health` comprueban el `200` con bases nuevas y bases existentes con o sin tablas. Comprueban el `503` y su línea de log cuando falta `SQLITE_DATABASE_URL`, SQLite no puede abrir el fichero, el fichero contiene texto plano, la URL apunta a otro motor, la URL de SQLite indica un driver desconocido o su esquema tiene dos separadores `+`. Las pruebas del fichero de texto, del driver desconocido y de los dos separadores también comprueban el cuerpo `{"error": "database unavailable"}` y una sola línea `ERROR`: con el código `sqlite.unmapped` en la primera y `sqlite.SQLITE_DATABASE_URL.invalid_url` en las otras dos.

La suite también cubre la validación Pydantic antes del acceso a la base, Swagger/OpenAPI, la persistencia de sesiones en disco, las escrituras concurrentes y la estructura del paquete (sin `database.py` ni SQLAlchemy). Las pruebas usan ficheros temporales. El flujo HTTP operativo verifica la credencial y comprueba la persistencia iniciando dos procesos Flask sucesivos sobre el mismo fichero.

## Fronteras entre capas

`docker compose run --rm setup` instala Import Linter con el extra `dev` en el entorno virtual del servicio. Ejecuta este comando desde la raíz.

```sh
docker compose run --rm --no-deps api-sqlite .venv/bin/lint-imports --no-cache
```

Para ejecutarlo con un entorno virtual local, instala `'.[dev]'` en lugar de `.` en la orden de instalación. Import Linter detecta ciclos entre módulos hermanos de `api_sqlite` y prohíbe los imports de `sqlite3`, `sqlalchemy` y del paquete de datos. Las excepciones permiten que `api_sqlite.health`, `api_sqlite.teacher_sessions`, `api_sqlite.operational_sessions` y `api_sqlite.student_notices` importen la raíz pública `data_access_sqlite`. El blueprint del panel también importa `data_access_sqlite.teacher_sessions` y el de avisos, `data_access_sqlite.student_notices`. `Code: check` ejecuta los mismos contratos para los cambios en `api-sqlite/`. [Mapa de capas y reglas](../docs/ARCHITECTURE.md#verificación-de-fronteras).

## Sesiones del panel

La SDK llama a estas rutas internas. Todas exigen `Authorization: Bearer <ATEMPO_SQLITE_SERVICE_TOKEN>`. Si la credencial del servicio falta o no es válida, responden `503`; si la petición no presenta la credencial correcta, responden `401`. El router conserva la credencial y la SDK autoriza a cada persona según el directorio. Las lecturas de sesión devuelven `{ revision, session, openedAt, records }` cuando encuentran una sesión. `openedAt` representa el instante de apertura en milisegundos desde epoch o `null`. En el recorrido conectado, `sessionId` es el UUID de la sesión programada en PostgreSQL.

- `GET /teacher-sessions/:sessionId` devuelve la sesión o `404`.
- `GET /teacher-sessions/states` devuelve `200` con un array de `{ sessionId, state, openedAt, closedAt? }`. Los instantes son milisegundos desde epoch; `closedAt` se omite si no consta. Con `?state=open` lo limita a las sesiones abiertas. La SDK cruza estos identificadores con las sesiones autorizadas del directorio.
- `GET /teacher-sessions/open` devuelve la primera sesión abierta por orden de inserción o `null`. Admite `?courseId=…` y conserva el flujo de demostración.
- `GET /teacher-sessions/attendances/by-student?studentId=…` devuelve `200` con la lista de registros del alumno que coinciden por igualdad exacta en las sesiones guardadas por el panel. Cada elemento contiene `sessionId`, `startsAt`, `checkedInAt` (`string` o `null`) y `status` (`pending`, `present`, `late` o `absent`). Devuelve `[]` si no hay registros. Exige un solo `studentId` con al menos un carácter distinto de espacio en blanco y conserva el valor íntegro para la búsqueda. Un parámetro ausente, repetido o inválido devuelve `400` antes de acceder a SQLite.
- `PUT /teacher-sessions/:sessionId` guarda el objeto completo. Con `revision: null` lo inserta y devuelve la revisión `1`. Con una revisión entera, escribe solo si coincide con la almacenada y devuelve la revisión incrementada. Un cuerpo o identificador inválido devuelve `400`. Un alta duplicada o una revisión obsoleta devuelve `409`. El fichaje conectado envía además `expectedStates`, la instantánea completa obtenida de `/teacher-sessions/states`. La comparación con los estados actuales y la escritura de marca y recibo se hacen en la misma transacción; si cambió cualquier estado, devuelve `409` para que la SDK vuelva a comprobar colisiones.
- En una apertura, `generation` identifica la versión reservada de planificación. `POST /teacher-sessions/:sessionId/cancel-opening` recibe `{ generation }` y devuelve `{ cancelled }`: cancela la generación de forma transaccional si no existe lista. Los guardados tardíos de una generación cancelada devuelven `409`. Las sesiones cerradas pueden incluir `closedAt` para conservar el instante de cierre.
- En ese `PUT`, el campo opcional `receipt` lleva `studentId`, `attemptId`, `status`, `checkedInAt` y `updatedAt`. La escritura guarda el recibo y la nueva revisión de la sesión en la misma transacción. Si el alumno ya tiene un recibo con ese identificador de intento, la operación devuelve `409` y conserva la revisión anterior.
- `POST /teacher-sessions/check-in-receipts/lookup` consulta por `studentId`, `attemptId` y, opcionalmente, `sessionId`. Devuelve `200` con `{ sessionId, startsAt, status, checkedInAt, updatedAt }` si coincide o `null` si falta el recibo. Un cuerpo inválido devuelve `400`.

Un fallo de configuración o de acceso a SQLite devuelve `503`. El log conserva el identificador del error. Los datos de sesión y asistencia quedan en la base.

## Avisos de los alumnos

La SDK llama a estas rutas internas. Las tres exigen `Authorization: Bearer <ATEMPO_SQLITE_SERVICE_TOKEN>` y responden con `Cache-Control: no-store`. Las reglas del aviso y la autorización de cada persona las aplica la SDK.

- `POST /student-notices` recibe `id` (UUID v4), `courseId`, `studentId`, `kind` (`late` o `absence`), `date` (`YYYY-MM-DD`), `arrivalTime` (`HH:MM` en un retraso, `null` en una ausencia), `reason` (`string` o `null`) y `createdAt` (instante UTC con milisegundos). Devuelve `201` con el aviso nuevo, o `200` con el que ya estaba guardado con ese `id`.
- `GET /student-notices?courseId=…` devuelve `200` con los avisos del curso.
- `POST /student-notices/lookup` recibe `{ "studentId" }` y devuelve `200` con los avisos del alumno. El identificador va en el cuerpo para que quede fuera de la URL y del log de acceso.

Las listas van por fecha de clase descendente y, dentro de cada día, por recepción descendente. Una entrada inválida devuelve `400`.

| Estado | Error | Caso |
| --- | --- | --- |
| `401` | `unauthorized`, con `WWW-Authenticate: Bearer` | Bearer ausente o distinto |
| `503` | `service_unavailable` | El servicio no tiene una credencial válida configurada |
| `503` | `database unavailable` | Fallo de configuración o de acceso a SQLite |
| `500` | `internal_error` | Fallo inesperado |

La credencial se comprueba antes de leer el cuerpo o abrir la base. El log de un fallo lleva un texto fijo y un código, sin datos del aviso.

## API operativa

Las ocho operaciones de alta, consulta y sustitución requieren el encabezado `Authorization: Bearer <token>`. La aplicación que llama conserva la credencial en su servidor y autoriza a cada usuario para el recurso y la operación solicitados, incluido el acceso a los listados generales. Mantén Flask en la red interna. Compose publica el puerto de desarrollo en loopback. Usa TLS cuando las peticiones con datos reales salgan del host.

| Método y ruta | Respuesta de éxito |
| --- | --- |
| `POST /sessions` | `201` con `{session}`, UUID generado y `Location` de la sesión |
| `GET /sessions` | `200` con `{sessions}`. Admite un único filtro opcional, `course_id` o `professor_id` |
| `GET /sessions/{session_id}` | `200` con `{session, attendances}` de una misma lectura |
| `PUT /sessions/{session_id}` | `200` con `{session}` y los campos editables sustituidos |
| `GET /sessions/{session_id}/attendances` | `200` con `{attendances}`. Una sesión existente puede tener una lista vacía |
| `POST /sessions/{session_id}/attendances` | `201` con `{attendance}`. El cuerpo incluye `student_id` |
| `PUT /sessions/{session_id}/attendances/{student_id}` | `200` con `{attendance}` y el estado, el método y el instante sustituidos |
| `GET /attendances` | `200` con `{attendances}` de todas las sesiones |

Los cuerpos de escritura son objetos JSON con campos del modelo operativo en `snake_case`. Las rutas de modificación toman sus identificadores de la URL. Cada marca se identifica por `(session_id, student_id)`. El paquete `data-access/sqlite` normaliza los UUID de entrada a minúsculas al validar altas, cambios y consultas. Al validar escrituras normaliza los instantes a UTC con milisegundos. Las lecturas serializan los valores guardados. Los esquemas de respuesta de Swagger también admiten identificadores históricos, fechas históricas legibles y enteros con signo. Las respuestas de estas operaciones llevan `Cache-Control: no-store`.

| Estado | Significado |
| --- | --- |
| `400` | Petición inválida (`invalid_request`) o regla del modelo incumplida (código del paquete de datos) |
| `401` | Credencial ausente o inválida (`unauthorized`) |
| `404` | Recurso ausente (`session.missing` o `attendance.missing`) |
| `409` | Conflicto, por ejemplo una marca duplicada (`attendance.taken`) |
| `500` | Fallo inesperado (`internal_error`) |
| `503` | Credencial de servicio sin configuración válida (`service_unavailable`), base inaccesible o fila operativa ilegible (`database unavailable`) |

Los errores devuelven un objeto JSON con una clave `error`. Flask valida la credencial antes de abrir SQLite. El `401` lleva `WWW-Authenticate: Bearer`. Para fallos de SQLite, el diagnóstico usa un texto fijo y el código del paquete. El registro de acceso de Werkzeug conserva la colección, el estado y el tamaño de respuesta y omite identificadores y parámetros de las rutas operativas.

## Health y Swagger

`GET /health` llama a `check()` de `data-access/sqlite` y devuelve `200` con `{ "status": "ok" }` si SQLite puede leer el catálogo principal de la base. La comprobación funciona con una base nueva o sin tablas y conserva las tablas y filas existentes.

Si el paquete lanza `ConfigurationError` o `PersistenceError`, devuelve `503` con `{"error": "database unavailable"}`. Flask registra una línea `ERROR` con un texto fijo y `código <id>`, como `código sqlite.SQLITE_DATABASE_URL.missing_env`. La línea omite el mensaje del error y la URL de la base.

La petición habitual va sin cuerpo. Si se envía un objeto JSON, Pydantic solo permite `{}`. Cualquier campo extra devuelve `400` antes de acceder a SQLite. OpenAPI no declara un request body para este GET.

Con el servidor activo, abre <http://localhost:3002/docs> y ejecuta **health → GET /health → Try it out → Execute**. El esquema OpenAPI JSON está en <http://localhost:3002/docs-json>.

Para probar el flujo operativo en Swagger, pulsa **Authorize** e introduce `Bearer <token>` en **ServiceBearer**. En cada operación, pulsa **Try it out**, usa el cuerpo de ejemplo cuando corresponda y pulsa **Execute**.

1. Ejecuta `POST /sessions` y copia el `session.id` del `201`.
2. Ejecuta `POST /sessions/{session_id}/attendances` con ese identificador. Copia el `attendance.student_id` del `201`.
3. Ejecuta `PUT /sessions/{session_id}/attendances/{student_id}` con ambos identificadores. El `200` devuelve el fichaje corregido.
4. Ejecuta `GET /sessions/{session_id}` para comprobar que la marca figura como `present_late`.
