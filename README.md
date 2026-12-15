# aTempo

aTempo registra la asistencia de los alumnos de una clase. Este repositorio tiene la app de escritorio (`desktop/`), la web del alumno (`web/`), la administración disponible en ambos clientes y la guía visual compartida.

La visión, los perfiles y las decisiones de producto están en [principles.md](principles.md).

La demo local de Electron funciona con datos de ejemplo sin Auth0. La web del alumno y la administración HTTP requieren Auth0 y `api-router`. Para arrancar web y Electron juntos, ejecuta `pnpm run atempo` desde la raíz.

## Arranque rápido con Auth0

Necesitas Node 24, pnpm 10.33.0, Docker disponible y un `.env` local con la [configuración de Auth0](api-router/README.md#auth0). En Windows y macOS, si Docker Desktop está instalado, el comando intenta iniciarlo cuando el motor no responde. En Linux, arranca manualmente el motor Docker antes de ejecutar el comando. Desde la raíz del checkout en Windows, macOS o Linux, ejecuta:

```sh
pnpm run atempo
```

El comando instala las dependencias de `web/` y `desktop/` si faltan y actualiza la copia instalada de `atempo-ui` cuando no coincide con `ui/`. Si una instalación falla o se interrumpe, el siguiente arranque vuelve a intentarla para la aplicación afectada. También compila la SDK y prepara los volúmenes Docker de las APIs. En el proyecto Compose `atempo` arranca el router, `api-postgresql`, `api-sqlite`, `api-rustfs` y Datasette con sus almacenes. `postgres-admin-migration` prepara el directorio de administración, `create-bucket` crea el bucket de justificantes e `init-db` prepara la base operativa que consulta Datasette. `api-sqlite-init` prepara las tablas operativas en la base de Flask.

El router escucha en el puerto 3000, la web en <http://localhost:5191> y Electron usa ese mismo router. Con `pnpm run atempo --port 3005` la web y Electron pasan a usar el puerto 3005. En un worktree dentro de `.worktrees/`, el script usa el `.env` de la copia principal si el worktree carece de uno. Los servicios Docker quedan arrancados al cerrar Electron. Para arrancar solo el router y sus servicios de persistencia, usa `pnpm run atempo --router-only`. Ese modo arranca `api-postgresql` con su base y `api-sqlite`. Usa las cuentas y contraseñas configuradas en Auth0.

La administración de Electron y la web guardan la organización, las personas, los cursos, las asignaciones y las sesiones programadas en PostgreSQL. Hoy guarda las sesiones de asistencia, los fichajes y sus correcciones en SQLite. El lanzador usa `ATEMPO_ADMIN_STATE_TOKEN` del entorno o del `.env` para comunicar el router con `api-postgresql`. Si falta, genera una credencial local y la reutiliza desde `.env.admin-state`, junto al `.env` y fuera de Git. Resuelve igual `ATEMPO_SQLITE_SERVICE_TOKEN`, la credencial con la que el router consulta la [API operativa](api-sqlite/README.md#api-operativa) de `api-sqlite` para el [Resumen de la organización](api-router/README.md#resumen-de-la-organización), y guarda la generada en `.env.sqlite-service`.

Los avisos de retraso y ausencia que envían los alumnos desde la [web](web/README.md#avisar-de-un-retraso-o-una-ausencia) o desde [Electron](desktop/README.md#probar-los-avisos) se guardan en la SQLite del servicio, y el profesor de la clase los consulta en **Hoy**. El router llega a las rutas de avisos de `api-sqlite` con la credencial de servicio `ATEMPO_SQLITE_SERVICE_TOKEN`. El lanzador la toma del entorno o del `.env`. Si falta, genera una local, la reutiliza desde `.env.sqlite-service`, junto al `.env` y fuera de Git, y la pasa a `api-router` y `api-sqlite`.

Para arrancar Electron o la web por separado, mira [desktop/README.md](desktop/README.md#arrancar) y [web/README.md](web/README.md#solo-la-web).

## Instalación

Docker instala el paquete [delivery-workflow](https://github.com/venturars/delivery-workflow) y las dependencias con las mismas versiones para todo el equipo: Node 24, pnpm 10.33.0 y APM 0.39.2. El porqué está en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#entorno-de-instalación).

Necesitas en tu ordenador:

- [Docker Desktop](https://www.docker.com/products/docker-desktop/), en marcha, con Docker Engine 25 o posterior.
- git, [GitHub CLI](https://cli.github.com) (`gh`), Node 24 o superior y bash, para el flujo de delivery-workflow. En Windows, con WSL o Git Bash.
- Un `.env` en la raíz, ignorado por Git, con dos valores:
  - `FORGE_TOKEN=tu_token`, para delivery-workflow. Crea el token en <https://github.com/settings/tokens/new?scopes=repo>: un token clásico de tu cuenta con el permiso `repo`. Un `.env` que ya use `GITHUB_TOKEN` sigue valiendo.
  - `ATEMPO_POSTGRES_PASSWORD`, con una contraseña aleatoria hexadecimal de 64 caracteres para PostgreSQL local.

  Las APIs montan solo su carpeta y no reciben el `.env`; el servicio `setup` y las herramientas de desarrollo conservan el montaje de raíz que necesitan. En CI se usa una contraseña efímera.

En Git Bash, genera y añade la contraseña a `.env` antes de ejecutar Compose:

```sh
printf 'ATEMPO_POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 32)" >> .env
```

No compartas ni subas ese fichero.

Una sola vez, al clonar:

```sh
git config core.hooksPath .githooks
docker compose run --rm setup
```

La primera vez, `setup` construye la imagen de Docker: tarda unos minutos. Las siguientes, unos segundos.

`setup` instala:

- delivery-workflow para OpenCode, Codex y Claude Code, en la raíz del proyecto.
- Las dependencias Node de `ui/`, `desktop/`, `docs/storybook/`, `sdk/`, `api-router/`, `api-postgresql/`, `api-rustfs/`, `blockend/` y `postgres/`, en volúmenes Docker. Con `api-postgresql/` van las de `data-access/postgres/` y `errors/node/`. Con `api-rustfs/` van las de `data-access/rustfs/` y `errors/node/`.
- `api-sqlite/` en un entorno virtual Linux, con `data-access/sqlite/` y `errors/python/` como editables.

Si ya tenías los volúmenes de antes de que `api-rustfs/` enlazara `data-access/rustfs/`, vuelve a lanzar `docker compose run --rm setup`. Los paquetes Node, el entorno Python y los datos de las APIs viven en volúmenes; las dependencias Linux no llegan a tu carpeta.

Desde entonces, git lanza `setup` después de `git pull`, de cambiar de rama o de un rebase si cambió `apm.yml`, `apm.lock.yaml`, un lockfile de pnpm, `api-sqlite/pyproject.toml`, `data-access/sqlite/pyproject.toml`, `errors/python/pyproject.toml`, el script de setup, el entrypoint, la lista de carpetas de dependencias (`docker/dependency-folders.txt`) o el `Dockerfile`. Si cambió el `Dockerfile`, el entrypoint o esa lista, reconstruye la imagen antes de instalar:

```sh
docker compose build
```

`docker compose run` usa la imagen existente si ya está creada. También puedes reconstruir y ejecutar `setup` en un paso con `docker compose run --build --rm setup`. Si Docker no está en marcha, git avisa y sigue; ejecuta ese comando cuando lo arranques.
`apm.yml` fija la versión de `venturars/delivery-workflow` con una etiqueta. Para cambiar de versión, sustituye esa etiqueta por la de la versión que quieras instalar, lanza `docker compose run --rm setup` y sube `apm.yml` y `apm.lock.yaml` en una pull request `chore`.

Si tu herramienta abre Dev Containers, como VS Code, puedes abrir el proyecto con `.devcontainer/devcontainer.json`: usa la misma imagen base, con un comando que mantiene el contenedor en marcha (etapa `devcontainer` del `Dockerfile`). Es opcional.

El entrypoint solo cambia el dueño de un volumen de dependencias la primera vez, cuando su carpeta raíz es de root. Si un volumen que ya es de `node` tiene ficheros de root dentro, fuerza el cambio con el servicio que lo monta (aquí `sdk` y su carpeta `/work/sdk/node_modules`):

```sh
docker compose run --rm --user root --entrypoint chown sdk -R node:node /work/sdk/node_modules
```

Los comandos de `pnpm` de cada proyecto se lanzan con `docker compose run --rm <servicio> pnpm <script>`; el README de cada proyecto dice cuáles.

## Servicios de Compose

Después de `docker compose run --rm setup`, las cuatro APIs arrancan juntas desde la raíz:

```sh
docker compose up api-router api-postgresql api-sqlite api-rustfs
```

Compose inicia PostgreSQL, RustFS, `create-bucket` y `api-sqlite-init` como dependencias. `docker compose up` sin nombres de servicio también arranca `rustfs` y `create-bucket`. Con Compose directamente, el router necesita además `ATEMPO_ADMIN_STATE_TOKEN` en el `.env` y, para los avisos de los alumnos y el Resumen de la organización, `ATEMPO_SQLITE_SERVICE_TOKEN`, como explica [api-router](api-router/README.md#docker-compose).

Compose comprueba la salud de cada API llamando a su `GET /health` desde dentro del contenedor, y `docker compose ps` muestra si el servicio está `healthy` o `unhealthy`. La comprobación se repite cada 5 s mientras la API arranca y cada 30 s después. En [api-router](api-router/README.md), la respuesta solo confirma que el proceso atiende. [api-postgresql](api-postgresql/README.md) comprueba además PostgreSQL, [api-sqlite](api-sqlite/README.md) que puede leer su base y [api-rustfs](api-rustfs/README.md) RustFS y el bucket. En Compose, ningún servicio espera a que una API esté `healthy` para arrancar. `pnpm run atempo` sí espera: usa `docker compose up -d --wait`, así que no sigue hasta que `api-router`, `api-postgresql`, `api-sqlite` y `api-rustfs` están `healthy`, y se detiene con un error si alguna queda `unhealthy`. Con `--router-only` espera a las tres primeras, que son las que arranca.

Drizzle Studio, SQLite operativo y blockend van en los perfiles `db`, `sqlite` y `blockend`. `postgres`, `rustfs` y `create-bucket` no tienen perfil, porque las APIs dependen de ellos. Compose no es obligatorio para los almacenes: cada README explica también cómo arrancarlos en el ordenador.

| Perfil | Arranque desde la raíz | Detalle |
| --- | --- | --- |
| `db` | `docker compose --profile db up -d postgres drizzle-studio` | [postgres](postgres/README.md#con-docker) |
| `sqlite` | `docker compose --profile sqlite up -d datasette` | [sqlite](sqlite/README.md#con-docker) |
| `blockend` | `docker compose --profile blockend up -d anvil otterscan` | [blockend](blockend/README.md#con-docker) |

RustFS con Docker está en [rustfs](rustfs/README.md#con-docker).

## Proyectos

Cada proyecto tiene sus dependencias y no hay workspace en la raíz. Los paquetes JavaScript usan pnpm 10.33.0 y versiones fijas. `api-sqlite/`, `data-access/sqlite/` y `errors/python/` usan Python y fijan sus dependencias en su `pyproject.toml`; `data-access/sqlite/` y `errors/python/` se instalan con uv 0.12.15 y su `uv.lock`.

### Escritorio

| Proyecto | Qué es |
| --- | --- |
| [desktop/](desktop/README.md) | App de escritorio para profesor, alumno y administración, con Electron y React. |

Las recetas de prueba, las comprobaciones y las [pruebas visuales](desktop/README.md#visual-test), con su smoke obligatorio, están en su README.

### Web y guía visual

| Proyecto | Qué es |
| --- | --- |
| [web/](web/README.md) | Portal del alumno y administración, con Vite y React, en el puerto 5191. |
| [docs/storybook/](docs/storybook/README.md) | Storybook, la fuente de verdad visual (Tailwind y daisyUI). |
| [ui/](ui/README.md) | Paquete `atempo-ui`: componentes y hojas de estilo compartidos, que usan `desktop/`, `web/` y Storybook. |

### SDK y APIs

| Proyecto | Qué es |
| --- | --- |
| [sdk/](sdk/README.md) | Paquete `atempo-sdk` con las reglas de administración, sesión y asistencia. |
| [api-router/](api-router/README.md) | API REST con NestJS entre los frontends y `atempo-sdk`. |
| [api-postgresql/](api-postgresql/README.md) | API REST con NestJS entre la SDK y PostgreSQL. |
| [api-sqlite/](api-sqlite/README.md) | Servicio Flask entre la SDK y SQLite, con una [API operativa interna](api-sqlite/README.md#api-operativa). |
| [api-rustfs/](api-rustfs/README.md) | API REST interna con Express para subir y descargar justificantes. |

### Acceso a datos y errores

| Proyecto | Qué es |
| --- | --- |
| [data-access/](data-access/README.md) | Librerías entre las APIs y los almacenes. No es un servicio HTTP. |
| [data-access/postgres/](data-access/postgres/README.md) | Acceso a PostgreSQL, en TypeScript. |
| [data-access/sqlite/](data-access/sqlite/README.md) | Acceso al SQLite de fichaje, en Python. |
| [data-access/rustfs/](data-access/rustfs/README.md) | Acceso a los justificantes en RustFS, en TypeScript. |
| [errors/node/](errors/node/README.md) | Paquete local `@atempo/errors`: clases de error y fábrica. |
| [errors/python/](errors/python/README.md) | Paquete local `atempo-errors`: clases de error y fábrica. |

### Almacenes

| Proyecto | Qué es |
| --- | --- |
| [postgres/](postgres/README.md) | Core PostgreSQL y Drizzle Studio para ver sus tablas. |
| [sqlite/](sqlite/README.md) | Esquema operativo de fichaje y fichero de consulta de Datasette. Flask y el escritorio usan sus propios ficheros. |
| [rustfs/](rustfs/README.md) | Bucket de justificantes y consola de RustFS. |
| [blockend/](blockend/README.md) | Anvil, Hardhat, un contrato por curso y Otterscan. |

## Documentación

| Documento | Para qué |
| --- | --- |
| [principles.md](principles.md) | Visión, usuarios, pantallas y decisiones de producto. |
| [docs/CONSTITUTION.md](docs/CONSTITUTION.md) | Lo que ya está decidido para construir. |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Arquitectura de las APIs, la SDK, la persistencia, la web y el escritorio, mapa de capas y entorno de instalación. |
| [docs/STYLE.md](docs/STYLE.md) | Temas y enlace a la guía visual. |
| [docs/guia](docs/guia/README.md) | Markdown generado desde Storybook para los agentes. No se versiona. |
| [docs/TREE.md](docs/TREE.md) | Árbol de carpetas de `web/`, `desktop/`, la SDK, `ui/`, las APIs, el acceso a datos, los errores y los almacenes. |
| [docs/POSTGRES.md](docs/POSTGRES.md) | Modelo del core PostgreSQL. |
| [docs/SQLITE.md](docs/SQLITE.md) | Modelo del SQLite operativo. |
| [docs/RUSTFS.md](docs/RUSTFS.md) | Modelo del bucket de justificantes. |
| [docs/BLOCKEND.md](docs/BLOCKEND.md) | Modelo de Anvil, Hardhat y el contrato. |
| [permanent-data.md](permanent-data.md) | Enlaces entre las cuatro bases. No es un quinto almacén. |
| [AGENTS.md](AGENTS.md) | Cómo se trabaja una spec. |
| [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) | Cómo contribuir: issues, ramas, commits, pull requests, CI y avisos de Discord. |
