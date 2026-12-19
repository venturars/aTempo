# aTempo

aTempo registra la asistencia de los alumnos de una clase. Este repositorio tiene la app de escritorio (`desktop/`), la web del alumno (`web/`), la administración disponible en ambos clientes y la guía visual compartida.

La visión, los perfiles y las decisiones de producto están en [principles.md](principles.md).

La demo local de Electron funciona con datos de ejemplo sin Auth0. La web del alumno y la administración HTTP requieren Auth0 y `api-router`. Para arrancar web y Electron juntos, ejecuta `pnpm run atempo` desde la raíz.

## Arranque rápido con Auth0

Necesitas Node 24, pnpm 10.33.0, Docker disponible y un `.env` local con la [configuración de Auth0](api-router/README.md#auth0). En Windows y macOS, si Docker Desktop está instalado, el comando intenta iniciarlo cuando el motor no responde. En Linux, arranca manualmente el motor Docker antes de ejecutar el comando. Desde la raíz del checkout en Windows, macOS o Linux, ejecuta:

```sh
pnpm run atempo
```

El comando instala las dependencias de `web/` y `desktop/` si faltan y actualiza la copia instalada de `atempo-ui` cuando no coincide con `ui/`. También compila la SDK y prepara los volúmenes Docker de las APIs. En el proyecto Compose `atempo` arranca el router, `api-postgresql`, `api-sqlite`, `api-rustfs` y Datasette con sus almacenes. `postgres-admin-migration` prepara el directorio de administración, `create-bucket` crea el bucket de justificantes e `init-db` prepara la base operativa que consulta Datasette. `api-sqlite-init` prepara las tablas operativas en la base de Flask.

Si la preparación falla y el comando puede comprobar que el instalador no llegó a arrancar, libera el bloqueo. Corrige el error y vuelve a arrancar. Si la instalación falla o se interrumpe y el bloqueo sigue presente, el mensaje indica su ruta. Comprueba y detén todos los procesos de instalación asociados, incluidos los que sigan activos después de cerrar el arranque. Cuando hayan terminado, elimina el directorio de bloqueo indicado y vuelve a arrancar. La marca de instalación pendiente se conserva para que se reintente la instalación.

El router escucha en el puerto 3000, la web en <http://localhost:5191> y Electron usa ese mismo router. Con `pnpm run atempo --port 3005` la web y Electron pasan a usar el puerto 3005. En un worktree dentro de `.worktrees/`, el script usa el `.env` de la copia principal si el worktree carece de uno. Los servicios Docker quedan arrancados al cerrar Electron. Para arrancar solo el router y sus servicios de persistencia, usa `pnpm run atempo --router-only`. Ese modo arranca `api-postgresql` con su base y `api-sqlite`. Usa las cuentas y contraseñas configuradas en Auth0.

PostgreSQL guarda la organización, las personas, los cursos, las asignaciones, las matrículas y las sesiones programadas. **Hoy** muestra al docente las sesiones de los cursos que tiene asignados. Al abrir una lista, el router usa el UUID de la sesión programada para guardar en SQLite el estado, los fichajes, los recibos y las correcciones. El alumno ve la próxima clase y el historial de los cursos en que está matriculado.

El lanzador usa `ATEMPO_ADMIN_STATE_TOKEN` para conectar el router con `api-postgresql` y `ATEMPO_SQLITE_SERVICE_TOKEN` para conectar con `api-sqlite`. Toma ambas credenciales del entorno o del `.env`. Si faltan, genera credenciales locales y las reutiliza desde `.env.admin-state` y `.env.sqlite-service`, junto al `.env` y fuera de Git.

Los avisos de retraso y ausencia de la clase de ejemplo, enviados desde la [web](web/README.md#avisar-de-un-retraso-o-una-ausencia) y consultados por el profesor en [Electron](desktop/README.md#probar-los-avisos), también se guardan en memoria aislada y se pierden al reiniciar el router. Con directorio persistente, las rutas del router usan los cursos y matrículas reales. El alumno puede enviar avisos y consultarlos en Resumen, consultar sus marcas y registrar la asistencia con el código de seis cifras de una sesión abierta en la que esté matriculado. Inicio mantiene el estado sin curso de ejemplo para fichas reales.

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

Compose inicia PostgreSQL, RustFS, `create-bucket` y `api-sqlite-init` como dependencias. `docker compose up` sin nombres de servicio también arranca `rustfs` y `create-bucket`. Con Compose directamente, configura `ATEMPO_ADMIN_STATE_TOKEN` y `ATEMPO_SQLITE_SERVICE_TOKEN` en el `.env` para el directorio, la asistencia conectada, los avisos y el Resumen de la organización. Consulta [la configuración del router](api-router/README.md#docker-compose).

Compose comprueba la salud de cada API llamando a su `GET /health` desde dentro del contenedor, y `docker compose ps` muestra si el servicio está `healthy` o `unhealthy`. La comprobación se repite cada 5 s mientras la API arranca y cada 30 s después. En [api-router](api-router/README.md), la respuesta solo confirma que el proceso atiende. [api-postgresql](api-postgresql/README.md) comprueba además PostgreSQL, [api-sqlite](api-sqlite/README.md) que puede leer su base y [api-rustfs](api-rustfs/README.md) RustFS y el bucket. En Compose, ningún servicio espera a que una API esté `healthy` para arrancar. `pnpm run atempo` sí espera: usa `docker compose up -d --wait`, así que no sigue hasta que `api-router`, `api-postgresql`, `api-sqlite` y `api-rustfs` están `healthy`, y se detiene con un error si alguna queda `unhealthy`. Con `--router-only` espera a las tres primeras, que son las que arranca.

Drizzle Studio, SQLite operativo y blockend van en los perfiles `db`, `sqlite` y `blockend`. `postgres`, `rustfs` y `create-bucket` no tienen perfil, porque las APIs dependen de ellos. Compose no es obligatorio para los almacenes: cada README explica también cómo arrancarlos en el ordenador.

| Perfil | Arranque desde la raíz | Detalle |
| --- | --- | --- |
| `db` | `docker compose --profile db up -d postgres drizzle-studio` | [postgres](postgres/README.md#con-docker) |
| `sqlite` | `docker compose --profile sqlite up -d datasette` | [sqlite](sqlite/README.md#con-docker) |
| `blockend` | `docker compose --profile blockend up -d anvil otterscan` | [blockend](blockend/README.md#con-docker) |

RustFS con Docker está en [rustfs](rustfs/README.md#con-docker).

### Staging QA

Combina `docker-compose.staging-qa.yml` con `docker-compose.yml` en la configuración de Staging QA (`-f docker-compose.yml -f docker-compose.staging-qa.yml`). El archivo adicional fija `API_MOCK=false` y `ATEMPO_ATTENDANCE_TIME_ZONE=Europe/Madrid` para el router de ese entorno. La zona IANA del servidor determina cómo se interpretan la fecha y las horas de la planificación. El reloj del servidor rige la apertura, la vigencia del código y la llegada.

#### Verificación previa a la integración

El recorrido automatizado pasó en un entorno efímero con PostgreSQL y SQLite persistidos, el archivo adicional de Staging QA y un proveedor local de OAuth/JWKS de prueba. Verificó la próxima clase, las listas abiertas en paralelo, el aislamiento, el fichaje sin duplicados y la recuperación de la marca y el recibo al recargar.

#### Aceptación manual después del despliegue

1. Confirma la versión desplegada en Staging QA y la zona `Europe/Madrid` del router. Usa una organización y cuentas de prueba habilitadas en Auth0, con correo verificado, una persona docente activa y una persona alumna activa.
2. Prepara un curso con el docente asignado, el alumno matriculado y sesiones para hoy y para una fecha futura. Prepara otro curso con una sesión para hoy a la misma hora. Usa la fecha civil de Staging QA y una hora viable para la comprobación.
3. Entra en Electron con el docente. En **Hoy**, elige la sesión del primer curso y abre su lista. Abre en paralelo la lista del otro curso desde una cuenta docente autorizada. Entra en la web con el alumno matriculado y comprueba la próxima clase. Ficha con el QR del primer curso o con su código de seis cifras y verifica que la llegada se aplica a la lista elegida.
4. Entra en **Hoy** con un docente activo sin cursos asignados de la misma organización. Comprueba que su vista está vacía y que el router rechaza consultar o abrir la lista del primer curso con esa cuenta. Entra en el portal con un alumno activo sin matrícula de la misma organización y comprueba que la agenda y el historial están vacíos. Verifica que el fichaje del primer curso se rechaza con esa cuenta y con otra cuenta alumna de una organización distinta. Repite el fichaje con la cuenta matriculada y comprueba que queda una sola marca.
5. Compara la fecha de la clase, el estado y el instante de llegada entre **Hoy** en Electron y **Resumen** en la web. **Hoy** presenta la hora en la zona de planificación correspondiente al instante de llegada y **Resumen** la muestra en la zona del navegador. Si difieren, convierte ambas horas a la misma zona para comprobar el instante. Recarga ambos clientes y vuelve a entrar con las mismas cuentas en perfiles limpios. Comprueba que muestran la misma marca guardada. Registra la versión, el resultado y la evidencia sin copiar credenciales ni datos de las cuentas.

La aceptación manual queda pendiente hasta completar estos pasos con el proveedor Auth0 de Staging QA.

## Despliegue de producción

La web y las APIs se despliegan por separado:

- La web es un Worker de Cloudflare bajo `*.workers.dev`. Su código está en `web/deploy/`: sirve el estático de `web/dist` y reenvía `/api` al router. Así la web y la API comparten sitio y las cookies llegan en todas las peticiones.
- Las APIs (`api-router`, `api-postgresql`, `api-sqlite` y `api-rustfs`) corren en una VM ARM64 de Oracle Always Free con `docker-compose.production.yml`. Caddy (`Caddyfile`) termina HTTPS en los puertos 80 y 443 y reenvía a `api-router`. Las demás APIs quedan en la red interna de Compose y no publican puerto.
- PostgreSQL está en Neon. La API operativa de sesiones y asistencias usa Turso: `api-sqlite` habla con Turso por HTTP. El router aplica la autorización por organización, curso y rol a las rutas de asistencia persistentes. Los justificantes están en R2, con las variables `RUSTFS_*`. La identidad la da Auth0 en su plan Free.

`pnpm run atempo` es el arranque local con Docker y Vite, no el despliegue de producción. Producción se lanza solo con el Compose de producción.

### Claves de entorno

Copia `.env.production.example` a `.env.production` en la VM. Ese fichero está ignorado por Git y se rellena allí, nunca en el repositorio. Las claves que importan al despliegue son:

- `ATEMPO_PUBLIC_HOST`: nombre público de la VM para el certificado de Caddy.
- `ATEMPO_WEB_ORIGIN`: origen HTTPS de la web en el Worker. El router lo usa en CORS con credenciales y en el origen de las cookies.
- `ATEMPO_PERSISTENCE=production`: sin el mock del panel y con los almacenes reales. El router no arranca si falta alguna de sus claves obligatorias.
- `ATEMPO_ADMIN_STATE_TOKEN`: el token que el router exige en producción para el estado de administración.
- `ATEMPO_SQLITE_SERVICE_TOKEN`: la credencial compartida por el router y `api-sqlite` para las sesiones, los avisos y el Resumen de la organización. Es obligatoria para el router en producción.
- `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET` y `AUTH0_AUDIENCE`: la configuración de Auth0.
- `DATABASE_URL`: la cadena de conexión a Neon para `api-postgresql`.
- `SQLITE_DATABASE_URL` y `TURSO_AUTH_TOKEN`: la URL de Turso en el esquema `libsql://` y su token. La URL de Turso va en `SQLITE_DATABASE_URL`; no existe una clave `TURSO_DATABASE_URL`.
- `RUSTFS_ENDPOINT`, `RUSTFS_PORT`, `RUSTFS_USE_SSL`, `RUSTFS_ACCESS_KEY` y `RUSTFS_SECRET_KEY`: el endpoint de R2 y sus credenciales.

### Primer despliegue en la VM

1. Aplica el esquema en Neon con `DATABASE_URL` en el entorno: `scripts/apply-neon-schema.sh`.
2. Aplica el esquema en Turso con `SQLITE_DATABASE_URL` y `TURSO_AUTH_TOKEN` en el entorno: `scripts/apply-turso-schema.sh`.

Los dos scripts son idempotentes. Leen las variables del entorno y no imprimen sus valores.

3. Levanta las APIs: `docker compose -f docker-compose.production.yml up -d --build`.
4. Comprueba el `/health` de las cuatro APIs con `scripts/smoke-deploy.sh`. Sale con 0 solo si las cuatro responden 200. Con `SMOKE_PUBLIC_URL` también sondea la URL pública por HTTPS.
5. Configura el origen de la API como secreto del Worker, desde `web/`: `pnpm exec wrangler secret put --config deploy/wrangler.toml ATEMPO_API_ORIGIN`, y pega la URL HTTPS de la VM cuando lo pida. El secreto no se guarda en el repositorio; sin él, el Worker responde `502 API_PROXY_UNAVAILABLE`.
6. Despliega la web: desde `web/`, `pnpm install`, `pnpm build` y `pnpm exec wrangler deploy --config deploy/wrangler.toml`, sin `--var`. Como el origen ya es secreto, esa orden no necesita más datos.

### Despliegues posteriores y backups

La reserva de planificación requiere que todas las instancias del router y los demás procesos que abren listas o modifican la planificación usen una versión que la respete. Antes de permitir escrituras de la nueva versión, detén los procesos antiguos, despliega y verifica primero la versión compatible de `api-sqlite` y después actualiza todos los procesos que abren listas o cambian la planificación. No repartas estas operaciones entre versiones antiguas y nuevas de SQLite: la versión antigua no aplica la protección frente a aperturas tardías. Una versión antigua del router tampoco debe retomarse sin resolver antes la compatibilidad de los datos. Mantén disponible SQLite para comprobar las sesiones históricas al editar o eliminar. Si una lista histórica guardada no coincide con su planificación, la apertura queda bloqueada y requiere conciliar manualmente ambos registros antes de continuar; no hay una conciliación automática.

Desde el ordenador, `sh scripts/deploy.sh` prepara las dependencias de `web/`, actualiza la copia de `atempo-ui` si hace falta y compila la web. Si falla alguno de esos pasos, el despliegue se detiene antes de actualizar la VM. Una vez compilada la web, el script ejecuta `git pull --ff-only`, `docker compose -f docker-compose.production.yml build neon-schema` y `docker compose -f docker-compose.production.yml run --rm --no-deps neon-schema` para aplicar el esquema de Neon, seguido de `build` y `up -d` en la VM y publica el Worker con `wrangler deploy` sin `--var`. Al final comprueba `/api/health` a través del Worker y muestra la URL pública. No imprime secretos.

Variables del script:

- `ATEMPO_VM_HOST` (obligatoria): host SSH de la VM.
- `ATEMPO_SSH_KEY` (obligatoria): ruta a la clave privada SSH de la VM.
- `ATEMPO_VM_USER` (opcional, por defecto `ubuntu`): usuario SSH.
- `ATEMPO_VM_DIR` (opcional, por defecto `/home/ubuntu/aTempo`): carpeta del repositorio en la VM.
- `ATEMPO_COPY_ENV=1` (opcional): copia `.env.production` local a la VM con `scp` después de compilar la web y antes de actualizar las APIs.

Para una copia de seguridad, `sh scripts/backup-deploy.sh` crea `backups/<fecha-hora>/` (ignorado por Git) con:

- `.env.production` local, con permisos 600.
- `neon-atempo.dump`: dump de Neon hecho con `pg_dump` desde un contenedor `postgres:18-alpine`, con `DATABASE_URL` de `.env.production`.
- `r2-justifications/`: el bucket `justifications` de R2, sincronizado con `amazon/aws-cli`. Las variables `RUSTFS_*` se usan como `AWS_*`.
- Turso: si la CLI `turso` está instalada, se intenta volcar la base. Si no, el script avisa de que Turso no se ha volcado y hay que usar sus exportaciones.

Variables del script de copia: `ATEMPO_ENV_FILE` (opcional, por defecto `.env.production`), `ATEMPO_BACKUP_STAMP` (opcional, nombre de la carpeta) y `ATEMPO_TURSO_DATABASE_NAME` (opcional, base de Turso para la CLI). Las demás claves salen de `.env.production`. La carpeta contiene secretos: guárdala fuera del ordenador.

### Despliegue desde GitHub Actions

`.github/workflows/deploy-production.yml` usa el tag de la release publicada o la rama, el tag o el commit que elijas en Actions → «Deploy: producción» → «Run workflow». El workflow guarda el SHA del checkout, ejecuta `node --test tests/deployment/*.test.mjs` y compila la web antes de conectarse a la VM. En la VM selecciona ese mismo commit y aplica el esquema de Neon. Si la migración pasa, reconstruye y levanta las cuatro imágenes y ejecuta `scripts/smoke-deploy.sh`. Después publica la web ya compilada en el Worker sin `--var` y comprueba `/api/health` a través de él.

Antes del primer despliegue, añade en Settings → Secrets and variables → Actions:

- Secretos: `ATEMPO_SSH_KEY` (clave privada SSH de la VM), `ATEMPO_VM_HOST` (host o IP pública de la VM), `ATEMPO_SQLITE_SERVICE_TOKEN` (credencial compartida por `api-router` y `api-sqlite`) y `CLOUDFLARE_API_TOKEN` (token con permiso de edición en Workers). El workflow copia esa credencial a `.env.production` en la VM antes de levantar las APIs; no la escribe en el repositorio ni en los logs.
- Variables: `CLOUDFLARE_ACCOUNT_ID` (account ID de Cloudflare). Opcionales: `ATEMPO_VM_USER` (por defecto `ubuntu`) y `ATEMPO_VM_DIR` (por defecto `/home/ubuntu/aTempo`).
- Opcional: el secreto `ATEMPO_VM_KNOWN_HOSTS` fija la huella SSH de la VM. Si falta, el workflow obtiene la huella con `ssh-keyscan`.

Las plantillas de DNS, TLS y la aplicación de Auth0 están en `deploy/templates/`: `dns-tls.example.txt` y `auth0-application.example.json`. Son ejemplos con valores neutros; los valores reales se ponen al configurar las cuentas.

- DNS: un registro A de `ATEMPO_PUBLIC_HOST` a la IP pública de la VM, en un servicio de nombres gratuito. Caddy pide el certificado de Let's Encrypt para ese nombre, así que los puertos 80 y 443 tienen que estar abiertos en la VM.
- Auth0: la aplicación usa los grants `password` y `refresh_token`. Sus URLs de callback, de cierre de sesión y de origen web son el origen HTTPS del Worker, el mismo que `ATEMPO_WEB_ORIGIN`.

Ejecuta `node --test tests/deployment/*.test.mjs` desde la raíz con Node 24.22.3 y pnpm. La suite funciona sin acceso a la VM ni a cuentas de despliegue. Cubre el orden del workflow, la imagen, el Compose, el origen de la web, la ausencia de estado en memoria y la detección de secretos en el repositorio.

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
