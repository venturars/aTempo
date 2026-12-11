# api-sqlite

Servicio Flask de persistencia local para SQLite. Abre la base a través de `data-access/sqlite/`, sin SQLAlchemy propio: hoy lo usa para el health, y delegará en ese paquete las lecturas y escrituras. `api-router/` no accede directamente a la base. Este servicio no usa ni sustituye `desktop/atempo.sqlite` y todavía no define tablas de dominio.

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

Desde la raíz, ejecuta `docker compose run --rm setup` para instalar `errors/python`, `data-access/sqlite` y este paquete en un entorno virtual Linux y luego `docker compose up api-sqlite`. El servicio queda en <http://localhost:3002>; dentro del contenedor escucha en `0.0.0.0`. El entorno virtual persiste en `api-sqlite-venv` y la base en `api-sqlite-data`. El servicio monta `data-access/sqlite/` y `errors/python/`, instalados como editables: un cambio en su código no pide volver a lanzar `setup`. Esta base es independiente de la SQLite de Electron. Para ejecutar las pruebas dentro del contenedor: `docker compose run --rm api-sqlite /work/api-sqlite/.venv/bin/python -m unittest discover -s tests -v`.

## Arranque y configuración

Con el entorno activado:

```sh
python -m api_sqlite
```

El servidor local escucha en `127.0.0.1:3002`. Configura `PORT` para cambiar el puerto. `SQLITE_DATABASE_URL` es obligatoria y no tiene valor por defecto: la lee `data-access/sqlite` en el primer `GET /health`, y sin ella el health responde `503`. Para arrancar en local, defínela antes, por ejemplo con `sqlite:///./api-sqlite.sqlite`; esa base es independiente de la de Electron. Compose ya la define.

## Pruebas

Con el entorno virtual activado, ejecuta las pruebas estándar de Python desde `api-sqlite/`:

```sh
python -m unittest discover -s tests -v
```

La suite cubre el health con SQLite, los 503 sin variable, con una base que no se abre y con una URL que no es de SQLite, la línea de log de cada 503, la validación Pydantic antes del acceso a la base, Swagger/OpenAPI y la estructura del paquete (sin `database.py` ni SQLAlchemy). Cada test aísla su base: pone `SQLITE_DATABASE_URL` con un fichero en un directorio temporal propio y llama a `reset_pool()` de `data_access_sqlite` al empezar y al terminar.

## Fronteras entre capas

`docker compose run --rm setup` instala Import Linter con el extra `dev` en el entorno virtual del servicio. Ejecuta este comando desde la raíz.

```sh
docker compose run --rm --no-deps api-sqlite .venv/bin/lint-imports --no-cache
```

Para ejecutarlo con un entorno virtual local, instala `'.[dev]'` en lugar de `.` en la orden de instalación. Import Linter detecta ciclos entre módulos hermanos de `api_sqlite` y prohíbe que la API importe `sqlite3`, `sqlalchemy` o cualquier submódulo de `data_access_sqlite`. El grafo distingue esos submódulos del módulo público `data_access_sqlite`. Solo `api_sqlite.health` puede importar ese módulo público, del que toma `check`, `ConfigurationError` y `PersistenceError`. `Code: check` ejecuta los mismos contratos para los cambios en `api-sqlite/`. [Mapa de capas y reglas](../docs/ARCHITECTURE.md#verificación-de-fronteras).

## Health y Swagger

`GET /health` llama a `check()` de `data-access/sqlite`, que ejecuta `SELECT 1`, y devuelve `200` con `{ "status": "ok" }` si la conexión funciona. Si el paquete lanza `ConfigurationError` o `PersistenceError`, responde `503` y deja una línea `ERROR` en el log de Flask con un texto fijo y `código <id>`, el `id` del error (por ejemplo `código sqlite.SQLITE_DATABASE_URL.missing_env`). La línea no lleva el mensaje del error ni la URL de la base. La petición habitual no lleva cuerpo. Si se envía un objeto JSON, Pydantic solo permite `{}`; cualquier campo extra devuelve `400` antes de acceder a SQLite. OpenAPI no declara un request body para este GET.

Con el servidor activo, abre <http://localhost:3002/docs> y ejecuta **health → GET /health → Try it out → Execute**. El esquema OpenAPI JSON está en <http://localhost:3002/docs-json>.
