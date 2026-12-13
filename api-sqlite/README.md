# api-sqlite

Servicio Flask que valida las peticiones de persistencia de la SDK. Delega el health y las operaciones de sesión del panel en `data-access/sqlite/`. Su base de datos es independiente de `desktop/atempo.sqlite` y del fichero operativo de `sqlite/`.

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

Desde la raíz, ejecuta `docker compose run --rm setup` para instalar `errors/python`, `data-access/sqlite` y este paquete en un entorno virtual Linux y luego `docker compose up api-sqlite`. Compose arranca el servicio también como dependencia de `api-router`. Publica el puerto en <http://127.0.0.1:3002>. La SDK lo alcanza por la red de Compose en `http://api-sqlite:3002`. El entorno virtual persiste en `api-sqlite-venv` y la base en `api-sqlite-data`. El servicio monta `data-access/sqlite/` y `errors/python/`, instalados como editables: un cambio en su código no pide volver a lanzar `setup`. Esta base es independiente de la SQLite de Electron. En el Compose de producción (`docker-compose.production.yml`) no hay volumen local: el servicio recibe `SQLITE_DATABASE_URL` con `libsql://` y `TURSO_AUTH_TOKEN` desde `.env.production`, y la base es Turso. Para ejecutar las pruebas dentro del contenedor: `docker compose run --rm api-sqlite /work/api-sqlite/.venv/bin/python -m unittest discover -s tests -v`.

## Arranque y configuración

El servidor local escucha en `127.0.0.1:3002`. Configura `PORT` para cambiar el puerto. `SQLITE_DATABASE_URL` es obligatoria y no tiene valor por defecto: `data-access/sqlite` la lee al abrir la conexión para el health o las rutas de sesiones. Si falta, la API responde `503`. Para arrancar en local, activa el entorno y defínela antes; esa base es independiente de la de Electron. Compose ya la define.

`SQLITE_DATABASE_URL` admite dos formas. Con `sqlite:///...` usa un fichero local, como en desarrollo. Con `libsql://<host>` (o `https://`) usa Turso por HTTP, y entonces `TURSO_AUTH_TOKEN` es obligatorio; `http://` no se admite como Turso: si falta, la API responde `503` con cuerpo `{"error": "database unavailable"}`, y el log registra el código `sqlite.TURSO_AUTH_TOKEN.missing_env`, sin mostrar el valor. Ese token va en el entorno, nunca en la URL. No existe una clave `TURSO_DATABASE_URL`.

Windows PowerShell:

```powershell
$env:SQLITE_DATABASE_URL = "sqlite:///./api-sqlite.sqlite"
python -m api_sqlite
```

macOS/Linux:

```sh
export SQLITE_DATABASE_URL=sqlite:///./api-sqlite.sqlite
python -m api_sqlite
```

## Pruebas

Con el entorno virtual activado, ejecuta las pruebas estándar de Python desde `api-sqlite/`:

```sh
python -m unittest discover -s tests -v
```

Las pruebas de `GET /health` comprueban el `200` con bases nuevas y bases existentes con o sin tablas. Comprueban el `503` y su línea de log cuando falta `SQLITE_DATABASE_URL`, SQLite no puede abrir el fichero, el fichero contiene texto plano, la URL apunta a otro motor o la URL de SQLite indica un driver desconocido. Las pruebas del fichero de texto y del driver desconocido también comprueban el cuerpo `{"error": "database unavailable"}` y una sola línea `ERROR` con los códigos `sqlite.unmapped` y `sqlite.SQLITE_DATABASE_URL.invalid_url`, respectivamente.

La suite también cubre la validación Pydantic antes del acceso a la base, Swagger/OpenAPI, la persistencia de sesiones en disco, las escrituras concurrentes y la estructura del paquete (sin `database.py` ni SQLAlchemy). Cada test aísla su base con `SQLITE_DATABASE_URL` apuntando a un fichero en un directorio temporal propio y llama a `reset_pool()` de `data_access_sqlite` al empezar y al terminar.

## Fronteras entre capas

`docker compose run --rm setup` instala Import Linter con el extra `dev` en el entorno virtual del servicio. Ejecuta este comando desde la raíz.

```sh
docker compose run --rm --no-deps api-sqlite .venv/bin/lint-imports --no-cache
```

Para ejecutarlo con un entorno virtual local, instala `'.[dev]'` en lugar de `.` en la orden de instalación. Import Linter detecta ciclos entre módulos hermanos de `api_sqlite` y prohíbe los imports de `sqlite3`, `sqlalchemy` y del paquete de datos. Las excepciones permiten que `api_sqlite.health` y `api_sqlite.teacher_sessions` importen las funciones y errores públicos de `data_access_sqlite`. Las operaciones de sesiones salen del módulo público `data_access_sqlite.teacher_sessions`. `Code: check` ejecuta los mismos contratos para los cambios en `api-sqlite/`. [Mapa de capas y reglas](../docs/ARCHITECTURE.md#verificación-de-fronteras).

## Sesiones del panel

La SDK llama a estas rutas internas. Las lecturas de sesión devuelven `{ revision, session, openedAt, records }` cuando encuentran una sesión. `openedAt` representa el instante de apertura en milisegundos desde epoch o `null`.

- `GET /teacher-sessions/:sessionId` devuelve la sesión o `404`.
- `GET /teacher-sessions/open` devuelve la primera sesión abierta por orden de inserción o `null`.
- `GET /teacher-sessions/attendances/by-student?studentId=…` devuelve `200` con la lista de registros del alumno que coinciden por igualdad exacta en las sesiones guardadas por el panel. Cada elemento contiene `sessionId`, `startsAt`, `checkedInAt` (`string` o `null`) y `status` (`pending`, `present`, `late` o `absent`). Devuelve `[]` si no hay registros. Exige un solo `studentId` con al menos un carácter distinto de espacio en blanco y conserva el valor íntegro para la búsqueda. Un parámetro ausente, repetido o inválido devuelve `400` antes de acceder a SQLite.
- `PUT /teacher-sessions/:sessionId` guarda el objeto completo. Con `revision: null` lo inserta y devuelve la revisión `1`. Con una revisión entera, escribe solo si coincide con la almacenada y devuelve la revisión incrementada. Un cuerpo o identificador inválido devuelve `400`. Un alta duplicada o una revisión obsoleta devuelve `409`.
- En ese `PUT`, el campo opcional `receipt` lleva `studentId`, `attemptId`, `status`, `checkedInAt` y `updatedAt`. La escritura guarda el recibo y la nueva revisión de la sesión en la misma transacción. Si el alumno ya tiene un recibo con ese identificador de intento, la operación devuelve `409` y conserva la revisión anterior.
- `POST /teacher-sessions/check-in-receipts/lookup` consulta por `studentId`, `attemptId` y, opcionalmente, `sessionId`. Devuelve `200` con `{ status, checkedInAt, updatedAt }` si coincide o `null` si falta el recibo. Un cuerpo inválido devuelve `400`.

Un fallo de configuración o de acceso a SQLite devuelve `503`. El log conserva el identificador del error. Los datos de sesión y asistencia quedan en la base.

## Health y Swagger

`GET /health` llama a `check()` de `data-access/sqlite` y devuelve `200` con `{ "status": "ok" }` si SQLite puede leer el catálogo principal de la base. La comprobación funciona con una base nueva o sin tablas y conserva las tablas y filas existentes.

Si el paquete lanza `ConfigurationError` o `PersistenceError`, devuelve `503` con `{"error": "database unavailable"}`. Flask registra una línea `ERROR` con un texto fijo y `código <id>`, como `código sqlite.SQLITE_DATABASE_URL.missing_env`. La línea omite el mensaje del error y la URL de la base.

La petición habitual va sin cuerpo. Si se envía un objeto JSON, Pydantic solo permite `{}`. Cualquier campo extra devuelve `400` antes de acceder a SQLite. OpenAPI no declara un request body para este GET.

Con el servidor activo, abre <http://localhost:3002/docs> y ejecuta **health → GET /health → Try it out → Execute**. El esquema OpenAPI JSON está en <http://localhost:3002/docs-json>.
