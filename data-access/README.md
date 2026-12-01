# data-access

SDK de acceso a datos de aTempo. Carpeta en la raíz, hermana de `desktop/`, `sdk/`, `api-postgresql/`, `api-sqlite/` y `api-rustfs/`. `sdk/` une el API-router con las `api-xxx`; `data-access/` une las `api-xxx` con la base de datos o el almacén. No es un servicio HTTP.

- [`postgres/`](postgres/README.md) — TypeScript, `@atempo/data-access-postgres`. Abre PostgreSQL. `api-postgresql/` lo usa para los cursos.
- [`sqlite/`](sqlite/README.md) — Python, `atempo-data-access-sqlite`. Abre SQLite (`session`, `attendance`). Lo usará `api-sqlite/`.
- [`rustfs/`](rustfs/README.md) — TypeScript, `@atempo/data-access-rustfs`. Abre RustFS (justificantes) con `@aws-sdk/client-s3` 3.943.0. Lo usará `api-rustfs/`; hoy ese servicio sigue con `minio`.

Las clases de error y la fábrica de errores viven en `errors/`, un paquete por lenguaje. No conocen aTempo: reciben el catálogo de labels, reasons y mensajes de cada paquete y devuelven la función que crea el error y `fail`.

- `errors/node/` es el paquete local `@atempo/errors` (`createErrorFactory`). `postgres/` y `rustfs/` lo enlazan con `"@atempo/errors": "link:../../errors/node"`, y `api-postgresql/` con `link:../errors/node`. No se publica en el registro de npm.
- `errors/python/` es el paquete local `atempo-errors` (`create_error_factory`). `sqlite/` lo enlaza con uv (`[tool.uv.sources]`). No se publica en PyPI.
