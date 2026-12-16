# Constitución de aTempo

Reglas básicas del proyecto. El detalle de producto sigue en [principles.md](../principles.md). Aquí solo queda lo que ya está decidido para construir.

## 1. Aplicación de escritorio

aTempo de escritorio es la aplicación del profesor. Sirve para registrar la asistencia de los alumnos de una clase.

## 2. Stack de `desktop/`

- **Electron** abre la ventana de escritorio.
- **React** pinta las pantallas.
- **Node** ejecuta el proceso principal de Electron.
- **Tailwind** pone los estilos con clases.
- **daisyUI** aporta los componentes (campo, botón, alert) encima de Tailwind.
- **atempo-ui** (`ui/`) envuelve esos componentes en React. Las pantallas usan `Button`, `Badge`, `Alert` y el resto de componentes del paquete, no las clases de daisyUI que ya tienen componente. El lint lo comprueba.
- **TanStack Router** elige la pantalla según la ruta del hash.
- **Zustand** guarda el estado de la pantalla en el renderer.
- **SQLite** es la base local. Se abre con `node:sqlite` y la clase `DatabaseSync` en el proceso principal.
- **pnpm** es el gestor de paquetes de `desktop/`. Las versiones van fijas, sin `^`.

## 3. Stack de `data-access/`

`data-access/` es la SDK de acceso a datos: carpeta en la raíz, hermana de `desktop/`, `sdk/`, `api-postgresql/` y `api-sqlite/`. Dentro hay un paquete TypeScript para PostgreSQL y un paquete Python para SQLite. No es un servicio HTTP: sin servidor, sin Swagger y sin servicio propio en Docker Compose. El servicio `api-postgresql` de Compose monta `data-access/postgres/` y `errors/node/`.

### `data-access/postgres/`

- **TypeScript** escribe el paquete.
- **pg 8.23.1** abre PostgreSQL (`DATABASE_URL`, timeout 3 s).
- **@atempo/errors** (`errors/node/`) da las clases de error y `createErrorFactory`. Se enlaza con `link:../../errors/node` y no se publica en npm.
- **pnpm** es el gestor de paquetes. Las versiones van fijas, sin `^`.

Fija los tipos del core (`organization`, `person`, `course`, `person_course`, `role`, `person_role`), las lecturas, las escrituras y las reglas que copia de PostgreSQL: `end_at > start_at`, `contract_address` `0x`+40 hex, student exclusivo y unicidades. El email se guarda recortado y en minúsculas, igual que `normalizeEmail` del escritorio. `contract_address` se guarda en hex minúsculas. `start_at` y `end_at` entran con `Z` o un desfase (`+01:00`) y salen en ISO UTC; `birth_date` en `YYYY-MM-DD`. Un delete quita en la misma transacción las filas hijas (`person_role`, `person_course`, cursos de la organización): o se borra todo o no se borra nada. `role` no se escribe. Si un objeto no cumple esos campos o reglas, o si una matrícula, un rol o un id no existen o ya están, lanza y no escribe en PostgreSQL. El paquete se organiza por funcionalidad (`organizations`, `people`, `roles`, `courses`, `enrollment`), no por tabla. Los cambios son parciales (`modify*`) y ninguna escritura devuelve `null`: si no escribe, lanza. `organization_admin` solo lo recibe quien registra la organización; no se asigna, no se quita y no se borra.

### `data-access/sqlite/`

- **Python** escribe el paquete.
- **SQLAlchemy Core 2.0.44** abre SQLite (`SQLITE_DATABASE_URL`).
- **Pydantic 2.14.4** define los contratos de `session` y `attendance` en `shared/types/`: modelos con `strict=True` y `frozen=True`. Cada campo valida con un `assert_*` de `shared/validation/` y lanza el error del catálogo.
- **atempo-errors** (`errors/python/`) da las clases de error y `create_error_factory`. Se enlaza como editable con `[tool.uv.sources]` y no se publica en PyPI.
- **uv 0.12.15** instala el paquete y fija las versiones en `uv.lock` (`uv sync --locked`).
- Las dependencias van fijadas en `data-access/sqlite/pyproject.toml`.

Fija los tipos de `session` y `attendance`, las lecturas, las escrituras y las reglas que copia de SQLite: `end_at > start_at`, `status` `open`/`closing`/`closed`, `closed_at` solo en `closed`, estados de asistencia y `check_in_method`. `start_at`, `end_at`, `closed_at` y `checked_in_at` entran con `Z` o un desfase y se guardan en ISO UTC (`2026-09-01T08:00:00.000Z`). Los UUID se guardan en minúsculas. `present` y `present_late` llevan `check_in_method` y `checked_in_at` dentro de la sesión; `absent` y `notified_absence` van sin fichaje. No comprueba la matrícula: `course_id` y `student_id` son referencias lógicas al core, sin FK. Un delete de sesión quita en la misma transacción las filas de `attendance`. Si un objeto no cumple esos campos o reglas, o si la sesión no existe o la asistencia ya está, lanza y no escribe. `api-sqlite/` importa este paquete: Flask transforma HTTP, delega en `data-access/sqlite/` y no escribe SQL.

## 4. Stack de `api-router/`

- **NestJS 11** expone REST y transforma las peticiones de los frontends.
- **@nestjs/swagger** documenta la API y sirve Swagger UI en `/docs` para pruebas manuales.
- **TypeScript** escribe el servicio.
- **pnpm** es el gestor de paquetes de `api-router/`. Las versiones van fijas, sin `^`.
- **dependency-cruiser 18.7.2** comprueba las fronteras entre capas de `api-router/`.

El paquete `atempo-sdk` en `sdk/` concentra la lógica de negocio. Sus capas son shared (`Result`, `AppError`), dominio, aplicación, infraestructura y composición. Los módulos Nest `organization/`, `person/` y `course/` traducen HTTP y llaman a la SDK. El adaptador HTTP del directorio guarda organizaciones, personas, cursos, asignaciones y sesiones programadas en PostgreSQL a través de `api-postgresql/`.

Auth0 vive en el módulo `auth/`. `AuthService` orquesta los casos de uso de identidad y llama a `afterAuth({ email })` tras el login, el alta o una consulta `me` correctos. `GET /auth/me` devuelve `{ email, person }` con Bearer y `{ email, profile, person }` con la cookie de acceso. La SDK resuelve la persona por el correo verificado y usa `null` cuando el directorio no la conoce. El router traduce `CONFIGURATION` y `PERSISTENCE` a 503 `POSTGRES_API_UNAVAILABLE` y `VALIDATION` a 400.

La SDK decide el perfil web a partir del correo verificado y aplica las reglas de la pestaña Hoy. El módulo `src/attendance/` adapta las peticiones de apertura y cierre de lista, código del QR, fichajes y correcciones; el roster sale del directorio persistente. Para el transporte HTTP, la SDK guarda las sesiones y sus asistencias en SQLite a través de `api-sqlite/`. En el portal del alumno, el router verifica la identidad con Auth0 y la SDK resuelve la matrícula por su correo verificado. El historial autenticado lee las marcas de la misma persistencia que el panel.

## 5. Stack de `api-postgresql/`

- **NestJS 11** expone REST hacia PostgreSQL.
- **@atempo/data-access-postgres** (`data-access/postgres/`) lee y escribe en PostgreSQL. Se enlaza con `link:../data-access/postgres`, y `@atempo/errors` con `link:../errors/node`.
- **dependency-cruiser 18.7.2** comprueba las fronteras entre capas. **pg** queda como dependencia de desarrollo, para los tests de `test/db/`.
- **@nestjs/swagger** documenta la API y sirve Swagger UI en `/docs` para pruebas manuales.
- **TypeScript** escribe el servicio.
- **pnpm** es el gestor de paquetes de `api-postgresql/`. Las versiones van fijas, sin `^`.

La administración usa el flujo frontend → `api-router` → `atempo-sdk` → `api-postgresql` → `data-access/postgres` → PostgreSQL. La ruta interna del directorio requiere una credencial de servicio. Nest transforma HTTP y delega en `data-access/postgres`, que guarda el directorio por colección y registro. Cada escritura comprueba la revisión vigente y confirma los cambios y la nueva revisión en una sola transacción.

## 6. Stack de `api-rustfs/`

- **Express 5** expone REST de persistencia de objetos en RustFS.
- **`@atempo/data-access-rustfs`** (`data-access/rustfs/`) habla con RustFS. Se enlaza con `link:../data-access/rustfs`, y `@atempo/errors` con `link:../errors/node`.
- **swagger-ui-express** documenta la API y sirve Swagger UI en `/docs` para pruebas manuales.
- **TypeScript** escribe el servicio.
- **pnpm** es el gestor de paquetes de `api-rustfs/`. Las versiones van fijas, sin `^`.

El tramo de persistencia es servidor autorizado → `api-rustfs` → `data-access/rustfs` → RustFS. El servidor autentica a la persona, valida su acceso al aviso asociado y autoriza la acción sobre la ficha. `api-rustfs` exige una credencial propia de servicio en las rutas de objetos y delega la persistencia en el paquete. `GET /health` llama a `check()`.

## 7. Stack de `data-access/rustfs/`

- **Paquete librería** `@atempo/data-access-rustfs` en `data-access/rustfs/`. No es un servicio HTTP.
- **TypeScript** escribe el SDK.
- **@atempo/errors** (`errors/node/`) da las clases de error y `createErrorFactory`. Se enlaza con `link:../../errors/node` y no se publica en npm.
- **`@aws-sdk/client-s3` 3.943.0** habla con RustFS (`forcePathStyle: true`, `region: "us-east-1"`). El paquete npm `minio` no entra en este SDK.
- **pnpm** 10.33.0. Las versiones van fijas, sin `^`.

El paquete abre el almacén. `api-rustfs` usa su interfaz pública para el diagnóstico y para guardar y recuperar los objetos.

## 8. Stack de `api-sqlite/`

- **Flask** expone el servicio local de persistencia.
- **Pydantic** valida los modelos de entrada y salida.
- **atempo-data-access-sqlite** (`data-access/sqlite/`) abre SQLite; `api-sqlite/` no trae SQLAlchemy propio.
- **Flasgger** sirve Swagger UI y OpenAPI para comprobar el servicio.
- **Python** ejecuta el paquete, que tiene sus dependencias fijadas en `api-sqlite/pyproject.toml`.

`api-sqlite/` delega el health y las operaciones internas de sesión del panel en `data-access/sqlite/`. Una tabla propia conserva una revisión y el estado de cada sesión del contrato HTTP. La base del servicio es independiente de `desktop/atempo.sqlite` y del fichero operativo de `sqlite/`.

## 9. Dónde seguir

- [STYLE.md](STYLE.md): los dos temas y el enlace a la guía visual.
- [ARCHITECTURE.md](ARCHITECTURE.md): capas del escritorio, flujo de `api-router/` y `sdk/`, la conexión de la SDK con `api-sqlite/`, las APIs de persistencia y los almacenes.
- [TREE.md](TREE.md): árboles de `desktop/`, `api-router/`, `sdk/`, `data-access/postgres/`, `data-access/sqlite/`, `data-access/rustfs/`, `errors/node/`, `errors/python/`, `api-postgresql/`, `api-rustfs/`, `api-sqlite/` y los almacenes.
