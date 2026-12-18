# data-access

SDK de acceso a datos de aTempo. Carpeta en la raíz, hermana de `desktop/`, `sdk/`, `api-postgresql/`, `api-sqlite/` y `api-rustfs/`. `sdk/` une el API-router con las `api-xxx`; `data-access/` une las `api-xxx` con la base de datos o el almacén. No es un servicio HTTP.

- [`postgres/`](postgres/README.md) — TypeScript, `@atempo/data-access-postgres`. Abre PostgreSQL. `api-postgresql/` lo usa.
- [`sqlite/`](sqlite/README.md) — Python, `atempo-data-access-sqlite`. Abre SQLite para el health, las sesiones y recibos del panel, y las tablas operativas `session` y `attendance`. `api-sqlite/` lo usa.
- [`rustfs/`](rustfs/README.md) — TypeScript, `@atempo/data-access-rustfs`. Abre RustFS (justificantes) con `@aws-sdk/client-s3` 3.943.0. `api-rustfs/` lo usa.

Las clases de error y la fábrica de errores viven en `errors/`, un paquete por lenguaje. No conocen aTempo: reciben el catálogo de labels, reasons y mensajes de cada paquete y devuelven la función que crea el error y `fail`.

- `errors/node/` es el paquete local `@atempo/errors` (`createErrorFactory`). `postgres/` y `rustfs/` lo enlazan con `"@atempo/errors": "link:../../errors/node"`, y `api-postgresql/` y `api-rustfs/` con `link:../errors/node`. No se publica en el registro de npm.
- `errors/python/` es el paquete local `atempo-errors` (`create_error_factory`). `sqlite/` lo enlaza con uv (`[tool.uv.sources]`). El entorno virtual de `api-sqlite/` lo instala editable desde su carpeta, en la misma orden de pip que `sqlite/`. No se publica en PyPI.
