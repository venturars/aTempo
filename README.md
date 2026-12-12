# aTempo

aTempo registra la asistencia de los alumnos de una clase. Este repositorio tiene la app de escritorio del profesor (`desktop/`), la web del alumno y la administración (`web/`) y la guía visual compartida.

La visión, los perfiles y las decisiones de producto están en [principles.md](principles.md).

La demo local de Electron puede funcionar con datos de ejemplo sin Auth0. La web del alumno y la administración requieren Auth0 y `api-router`. Para arrancar web y Electron juntos, ejecuta `pnpm run atempo` desde la raíz.

## Arranque rápido con Auth0

Necesitas Node 24, pnpm 10.33.0, Docker disponible y un `.env` local con la configuración de Auth0. En Windows y macOS, si Docker Desktop está instalado, el comando intenta iniciarlo cuando el motor no responde. En Linux, arranca manualmente el motor Docker antes de ejecutar el comando. Desde la raíz del checkout en Windows, macOS o Linux, ejecuta:

```sh
pnpm run atempo
```

El comando instala las dependencias de `web/` y `desktop/` si faltan, compila la SDK y prepara los volúmenes Docker de las APIs. En el proyecto Compose `atempo` arranca el router, `api-postgresql`, `api-sqlite`, `api-rustfs` y Datasette con sus almacenes. `postgres-admin-migration` prepara el directorio de administración, `create-bucket` crea el bucket de justificantes e `init-db` prepara la base operativa que consulta Datasette.

El router escucha en el puerto 3000, la web en <http://localhost:5191> y Electron usa ese mismo router. Con `pnpm run atempo --port 3005` la web y Electron pasan a usar el puerto 3005. En un worktree dentro de `.worktrees/`, el script usa el `.env` de la copia principal si el worktree carece de uno. Los servicios Docker quedan arrancados al cerrar Electron. Para arrancar solo el router y sus servicios de persistencia, usa `pnpm run atempo --router-only`. Ese modo arranca `api-postgresql` con su base y `api-sqlite`. Usa las cuentas y contraseñas configuradas en Auth0.

La administración guarda la organización, las personas, los cursos, las asignaciones y las sesiones programadas en PostgreSQL. El lanzador usa `ATEMPO_ADMIN_STATE_TOKEN` del entorno o del `.env` para comunicar el router con `api-postgresql`. Si falta, genera una credencial local y la reutiliza desde `.env.admin-state`, junto al `.env` y fuera de Git.

## Desarrollo aislado de Electron

El arranque habitual de web y Electron es `pnpm run atempo`, descrito arriba. Las siguientes recetas arrancan solo Electron para depuración y pruebas de escenarios; no sustituyen el comando de la aplicación completa.

Para abrir Electron en tu ordenador necesitas Node 24 y pnpm 10.33.0. Desde la raíz de la copia que vas a revisar, instala las dependencias nativas y arranca la aplicación:

```sh
cd desktop
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm dev
```

Comprueba que las versiones muestran `v24.x` y `10.33.0`.

Desde un arranque nuevo, usa el formulario **Entrar** con una de estas cuentas públicas de ejemplo:

| Perfil | Correo | Contraseña | Destino |
| --- | --- | --- | --- |
| Profesor | `profesor@atempo.test` | `Profesor123!` | Hoy, en el panel del profesor |
| Alumno | `ada.lopez@clase.test` | `clase-2026` | Dashboard de Ada López |
| Administración | `admin@atempo.test` | `admin-demo` | La misma administración que la web: Personas, Cursos y Mis clases |

La pestaña Hoy usa un cliente de la API con datos simulados. Para depurar otro escenario con Electron aislado, arranca desde la raíz con `pnpm run demo:desktop -- --api-fixture=<nombre>`: `empty` (sin clases hoy), `denied` (sin acceso), `unauthenticated` (sesión caducada: vuelve al login), `network` (las escrituras no llegan), `timeout` (las escrituras no responden en 10 segundos), `server-error` (las escrituras responden 500), `conflict` (la clase se abrió desde otro sitio), `expired-code` (el primer código del QR llega caducado) o `code-unavailable` (las dos primeras peticiones del código fallan).

Para que la pestaña Hoy hable HTTP con `api-router`, arráncalo con `pnpm run atempo --router-only` y abre la app desde `desktop/` con `ATEMPO_API_ROUTER_URL=http://localhost:3000 pnpm exec electron-vite dev -- --api-transport=http`. El proceso principal añade el token de acceso del login a las peticiones. Si falta, el router responde `401` y la pestaña vuelve al login. `api-sqlite` guarda las sesiones, los fichajes y los datos de la última corrección de cada registro entre reinicios del router. «Simular llegada» y «Volver a abrir» son controles del modo demo y quedan desactivados con HTTP.

### Probar la invitación de profesor

Con las dependencias de `desktop/` instaladas, detén el arranque normal y abre la demo con este comando desde `desktop/`.

```sh
pnpm dev -- --invitation=731905
```

1. En **Hola, Lucía**, escribe una contraseña de al menos 8 caracteres y pulsa **Entrar**. Se activa `lucia.martin@atempo.test` y se abre **Hoy**.
2. Pulsa tu nombre al pie de la barra lateral y selecciona **Cerrar sesión**. Vuelve a entrar con el correo de Lucía y la contraseña que elegiste.
3. Si vuelves a abrir la misma invitación durante ese arranque, aparece el login con un aviso de que la cuenta ya está activada.

El comando simula el enlace de invitación. El envío de correo y la apertura de Electron desde un enlace real están pendientes. Usa `--invitation=264018` para probar a Bruno Sanz como alumno o `--invitation=000000` para ver el aviso de enlace no válido.

### Cambiar la contraseña del profesor

1. En el panel de profesor, pulsa tu nombre y elige **Cambiar contraseña**.
2. Escribe la contraseña actual y una nueva de al menos 8 caracteres. Repite la nueva y pulsa **Guardar contraseña**.
3. Usa **Cerrar sesión** para comprobar que la contraseña anterior se rechaza y que la nueva abre el panel.

Las invitaciones activadas y los cambios de contraseña duran hasta que recargas el renderer o reinicias Electron.

## Probar Próxima clase en Electron

1. Arranca `pnpm run atempo` con la configuración de [Auth0 de prueba](#arranque-rápido-con-auth0) y usa cuentas de prueba autorizadas. Auth0 debe emitir el token de acceso del alumno con su `sub`, su `email` y el indicador booleano `email_verified` en `true`. Entra en la [administración web](http://localhost:5191/admin) con la cuenta administradora de una organización de prueba.
2. En **Personas**, da de alta a un profesor y registra al alumno con el correo de la cuenta de prueba que usarás en Electron. En **Cursos**, crea tres cursos con ese profesor y selecciona al alumno al guardar dos de ellos.
3. En la ficha de cada curso, usa **Programar sesión**. Programa una sesión pasada y dos futuras entre los cursos con matrícula. En el curso sin matrícula, programa una sesión futura que empiece antes que las otras dos. Usa la fecha y hora locales del equipo que ejecuta Electron.
4. En Electron, inicia sesión con la cuenta Auth0 del alumno y abre **Próxima clase** desde `#/student/dashboard`. Comprueba que muestra el curso, la fecha y la hora de inicio de la primera sesión futura de sus cursos. Pulsa **Volver** para regresar al dashboard.
5. En administración, reprograma la primera sesión para que empiece después de la segunda. Abre de nuevo **Próxima clase** y comprueba que muestra la segunda. Pulsa **Volver**.
6. Cambia las fechas u horas de las sesiones de los cursos del alumno para que todas hayan empezado. Abre **Próxima clase**, comprueba el estado vacío y pulsa **Volver**.
7. En uno de los cursos con matrícula, reprograma una de sus sesiones para que empiece en el futuro. Abre **Próxima clase**, comprueba que aparece esa sesión y pulsa **Volver**.
8. Retira al alumno de ese curso desde **Editar curso** y deja la misma sesión futura en el calendario. Abre **Próxima clase**, comprueba el estado vacío y pulsa **Volver** para regresar al dashboard.

La demo aislada muestra el estado vacío con su cuenta de ejemplo. Para consultar el calendario persistido, usa el arranque integrado con Auth0 y la cuenta de prueba matriculada.

## Probar el QR, el historial y las correcciones

1. Arranca `pnpm run atempo`. Como profesor en Electron, entra en **Hoy** y pulsa **Abrir lista**. El QR y el código de seis cifras cambian cada 30 segundos.
2. En la web del alumno, inicia sesión con Auth0 como Ada López (`ada.lopez@clase.test`). Abre el enlace del QR o escribe el código en **Registrar asistencia**. Comprueba en **Hoy** que la llegada de Ada aparece en unos segundos.
3. Abre **Resumen** en la web y compara la fecha, la hora y el estado con la marca de **Hoy**. Puedes abrir el resumen en otro navegador con la misma cuenta. En Electron integrado, inicia sesión como Ada y abre **Resumen de asistencia**. Ambos historiales muestran la hora guardada, también si un espacio separa la fecha de la hora. Si quieres ver el panel del profesor y el historial de Electron en la misma ventana, alterna las cuentas. **Registrar asistencia** en Electron lleva a las instrucciones y al enlace para abrir el portal web.
4. Como profesor, cambia el estado o la hora con la lista abierta o cerrada. Puedes añadir un motivo y consultar la corrección al pasar el ratón por el estado. Comprueba la marca corregida al volver a abrir **Resumen** en la web o **Resumen de asistencia** en Electron. Si el historial de Electron ya está abierto, se actualiza al recuperar el foco de la ventana.

La web confirma la llegada en cuanto se registra. Si falla la lectura posterior del historial, **Inicio** conserva la hora confirmada de esa clase. En **Resumen**, pulsa **Reintentar** para volver a leer las marcas guardadas. Si el profesor corrigió o retiró la marca, el reintento aplica ese cambio y **Inicio** deja de usar el comprobante temporal.

El historial autenticado lee del servidor las marcas que usa el panel del profesor. Si caduca el acceso durante la lectura, el cliente intenta restaurar su sesión y reintenta una vez. Si la sesión sigue sin ser válida, descarta el historial y vuelve al login. Al cerrar sesión o cambiar de cuenta en otra pestaña del mismo origen, la web descarta el historial anterior y oculta las pantallas privadas hasta comprobar la sesión. Si la comprobación falla, ofrece **Reintentar**. También descarta cualquier `200` del historial cuyo correo verificado no coincide con la cuenta activa.

### Probar el QR desde un móvil en la misma wifi

El QR abre el sitio del alumno, que el arranque integrado sirve en <http://localhost:5191>. Desde un móvil, usa la IP del ordenador en la wifi. Configura `ATEMPO_WEB_ORIGIN=http://<ip-del-ordenador>:5191` en el `.env` de la raíz y arranca el router con `pnpm run atempo --router-only`. En otra terminal, ejecuta `pnpm --dir web dev --host 0.0.0.0` para que el móvil alcance Vite. El origen configurado debe coincidir con la dirección que abre el móvil. Desde `desktop/`, arranca Electron con el transporte HTTP y el sitio del alumno en esa dirección. El ejemplo usa macOS/Linux. En PowerShell, asigna las dos variables con `$env:` antes de ejecutar `pnpm`.

```sh
VITE_STUDENT_SITE_URL="http://<ip-del-ordenador>:5191" ATEMPO_API_ROUTER_URL=http://localhost:3000 pnpm exec electron-vite dev -- --api-transport=http
```

### Probar el lector simulado de Electron

En la demo aislada, inicia sesión con la cuenta local de Ada. Pulsa **Registrar asistencia**, **Escanear** y **Llegar a las 08:58**. Debe aparecer el estado **Presente** con la hora **08:58**. Pulsa **Volver** y **Resumen de asistencia** para comprobar la nueva entrada en el historial de ejemplo.

El correo admite mayúsculas y espacios laterales; la contraseña debe coincidir exactamente. Una contraseña incorrecta o un correo desconocido muestran un error y conservan el login.

Las cuentas, las invitaciones activadas, la sesión, la asistencia y los cambios de ejemplo viven en memoria del renderer. Recargarlo o reiniciar completamente la aplicación vacía la sesión y restablece los datos de ejemplo. Para empezar desde cero, sal con **Cmd+Q** en macOS (cerrar solo la ventana no termina el proceso), detén `pnpm dev` con **Ctrl+C** y vuelve a ejecutarlo desde `desktop/`.

El lector ofrece lecturas simuladas. El historial y la lista del profesor de la demo aislada usan sus propios datos de ejemplo en memoria.

## Desarrollo aislado de la web

El comando `pnpm run atempo` sirve la web automáticamente en el puerto 5191. Usa este arranque aislado solo para depurar la web sin Electron o para exponer Vite en la red local:

La web requiere un `.env` de Auth0 en la raíz, Docker y Node 24 con pnpm 10.33.0. Desde la raíz, arranca el router sin abrir Electron:

```sh
pnpm run atempo --router-only
```

En otra terminal, con Node 24 y pnpm 10.33.0:

```sh
cd web
pnpm install --frozen-lockfile
pnpm dev
```

Abre <http://localhost:5191/> para el alumno o <http://localhost:5191/admin> para administración. Inicia sesión con `ada.lopez@clase.test` para Ada López o `profesor@atempo.test` para entrar al panel demo como Ventura Rodríguez. Las contraseñas son las de esas cuentas en Auth0. **Crear cuenta**, en `/admin`, registra una organización nueva y entra en su administración. La activación de invitaciones desde el login web todavía no está disponible.

## Qué hay

| Carpeta | Qué es |
| --- | --- |
| `desktop/` | Prototipo para profesor y alumno con Electron y React; las demos usan datos en memoria. La pantalla de arranque es el login. Cada pantalla tiene su dirección en el hash, por ejemplo `#/student/dashboard` para el dashboard del alumno. |
| `web/` | Portal del alumno y administración con Vite y React, en el puerto 5191. |
| `api-router/` | API REST con NestJS entre los frontends y `atempo-sdk`. Auth0 vive en `src/auth/`, orquestado por `AuthService`; tras login, register y `me` llama a `afterAuth`. |
| `sdk/` | Paquete `atempo-sdk` con las reglas de administración, sesión y asistencia. Usa `api-postgresql/` para el directorio, que consulta al resolver `afterAuth({ email })`, y `api-sqlite/` para las sesiones y asistencias de Hoy. El router expone los casos de uso por HTTP. |
| `ui/` | Paquete `atempo-ui`: componentes de interfaz compartidos por `desktop/`, `web/` y Storybook. Tiene los estilos compartidos (tokens, temas y fuentes) y la paginación. |
| `data-access/` | Acceso a datos. `postgres/` (TypeScript, `@atempo/data-access-postgres`) es la SDK de PostgreSQL, `sqlite/` (Python, `atempo-data-access-sqlite`) la de SQLite de fichaje y `rustfs/` (TypeScript, `@atempo/data-access-rustfs`) la de justificantes en RustFS. No es un servicio HTTP. `api-postgresql/` usa `postgres/`, `api-sqlite/` usa `sqlite/` para el health y las sesiones del panel y `api-rustfs/` usa `rustfs/`. |
| `errors/` | `node/` es el paquete local `@atempo/errors` (clases de error y fábrica `createErrorFactory`); lo enlazan `data-access/postgres/` y `data-access/rustfs/` con `link:../../errors/node`, y `api-postgresql/` y `api-rustfs/` con `link:../errors/node`, y no se publica en npm. `python/` es el paquete local `atempo-errors` (clases de error y fábrica `create_error_factory`); lo enlaza `data-access/sqlite/` con uv (`[tool.uv.sources]`), el entorno virtual de `api-sqlite/` lo instala editable desde su carpeta junto a `data-access/sqlite/`, y no se publica en PyPI. |
| `api-postgresql/` | API REST con NestJS entre la SDK y PostgreSQL. El router llega al directorio a través de la SDK y esta API delega las lecturas y escrituras en `data-access/postgres`. |
| `api-rustfs/` | API REST con Express entre la SDK y RustFS (persistencia de objetos). Abre RustFS a través de `data-access/rustfs/`. |
| `api-sqlite/` | Servicio Flask con Pydantic entre la SDK y SQLite. Abre SQLite a través de `data-access/sqlite/`, que usa para el health y las sesiones del panel. |
| `postgres/` | Core PostgreSQL y Drizzle Studio para ver sus tablas. No se abre desde el escritorio ni desde el API-router. |
| `sqlite/` | SQLite operativo de fichaje y Datasette. Distinto del `atempo.sqlite` del escritorio. |
| `rustfs/` | Justificantes (bucket `justifications`) y consola de RustFS. |
| `blockend/` | Anvil, Hardhat, contrato por curso y Otterscan. |
| `docs/storybook/` | Fuente de verdad visual: Tailwind y daisyUI. Las pantallas usan las clases. No hay un paquete de componentes. |
| `docs/guia/` | Markdown generado desde Storybook. No se versiona. Lo leen los agentes. |
| `docs/` | Cómo se construye: constitución, arquitectura, estilo, árbol y modelo de cada almacén. |
| `permanent-data.md` | Enlaces entre las cuatro bases. No es un quinto almacén. |

Cada servicio tiene sus dependencias propias y no hay workspace en la raíz. Los paquetes JavaScript usan pnpm 10.33.0 y versiones fijas. `api-sqlite/`, `data-access/sqlite/` y `errors/python/` usan Python y dependencias fijadas en su `pyproject.toml`; `data-access/sqlite/` y `errors/python/` se instalan con uv 0.12.15 y su `uv.lock`. `data-access/rustfs/` se instala y se prueba en el ordenador. `postgres/`, `sqlite/`, `blockend/` y `rustfs/` se instalan y arrancan en el ordenador. Compose de la raíz orquesta los mismos procesos; no es requisito. PostgreSQL operativo, SQLite operativo y blockend van en los perfiles `db`, `sqlite` y `blockend`. RustFS y `create-bucket` no tienen perfil, porque `api-rustfs` depende de ellos. Ninguno entra en el compose de instalación. El modelo de cada una está en `docs/` (nombres en MAYÚSCULAS) y el arranque nativo en su `README.md`.

| Almacén | Visor | URL |
| --- | --- | --- |
| PostgreSQL | Drizzle Studio | <https://local.drizzle.studio> |
| SQLite operativo | Datasette | <http://localhost:8001> |
| RustFS | Consola | <http://localhost:9001/rustfs/console/> |
| Anvil | Otterscan | <http://localhost:5100> |

## Instalación

Docker instala el paquete [delivery-workflow](https://github.com/venturars/delivery-workflow) y las dependencias con las mismas versiones para todo el equipo: Node 24, pnpm 10.33.0 y APM 0.39.2. El porqué está en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#entorno-de-instalación).

Necesitas en tu ordenador:

- [Docker Desktop](https://www.docker.com/products/docker-desktop/), en marcha.
- git, [GitHub CLI](https://cli.github.com) (`gh`), Node 20 o superior y bash, para el flujo de delivery-workflow. En Windows, con WSL o Git Bash.
- Un `.env` en la raíz, ignorado por Git. Añade `GITHUB_TOKEN=tu_token` para delivery-workflow y `ATEMPO_POSTGRES_PASSWORD` con una contraseña aleatoria hexadecimal de 64 caracteres para PostgreSQL local. Crea el token en <https://github.com/settings/tokens/new?scopes=repo>: un token clásico de tu cuenta con el permiso `repo`. Las APIs montan solo su carpeta y no reciben el `.env`; el servicio `setup` y las herramientas de desarrollo conservan el montaje de raíz que necesitan. En CI se usa una contraseña efímera.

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

`setup` instala delivery-workflow para OpenCode, Codex y Claude Code en la raíz del proyecto, las dependencias Node de `ui/`, `desktop/`, `docs/storybook/`, `sdk/`, `api-router/`, `api-postgresql/`, `api-rustfs/`, `blockend/` y `postgres/` en volúmenes Docker (con `api-postgresql/` también las de `data-access/postgres/` y `errors/node/`, y con `api-rustfs/` las de `data-access/rustfs/` y `errors/node/`), y `api-sqlite/` en un entorno virtual Linux, junto con `data-access/sqlite/` y `errors/python/` como editables. Si ya tenías los volúmenes de antes de que `api-rustfs/` enlazara `data-access/rustfs/`, vuelve a lanzar `docker compose run --rm setup`. Los paquetes Node, el entorno Python y los datos de las APIs viven en volúmenes; las dependencias Linux no llegan a tu carpeta.

Desde entonces, git lanza `setup` después de `git pull`, de cambiar de rama o de un rebase si cambió `apm.yml`, `apm.lock.yaml`, un lockfile de pnpm, `api-sqlite/pyproject.toml`, `data-access/sqlite/pyproject.toml`, `errors/python/pyproject.toml`, el script de setup, el entrypoint o el `Dockerfile`. Si cambió el `Dockerfile` o el entrypoint, reconstruye la imagen antes de instalar:

```sh
docker compose build
```

`docker compose run` usa la imagen existente si ya está creada. También puedes reconstruir y ejecutar `setup` en un paso con `docker compose run --build --rm setup`. Si Docker no está en marcha, git avisa y sigue; ejecuta ese comando cuando lo arranques.
`apm.yml` fija `venturars/delivery-workflow#v2.9.0`. Para cambiar de versión, sustituye esa etiqueta por la de la versión que quieras instalar, lanza `docker compose run --rm setup` y sube `apm.yml` y `apm.lock.yaml` en una pull request `chore`.

Si tu herramienta abre Dev Containers, como VS Code, puedes abrir el proyecto con `.devcontainer/devcontainer.json`: usa la misma imagen. Es opcional.

## Postgres

Instalación y arranque en el ordenador: [postgres/README.md](postgres/README.md). Visor: Drizzle Studio en <https://local.drizzle.studio>. Tests: `createdb atempo_schema_test` y `PGDATABASE=atempo_schema_test sh test/run.sh` desde `postgres/`.

### Con Docker (orquestador)

Necesitas Docker Desktop en marcha, como en [Instalación](#instalación).

Desde la raíz del repositorio:

1. Arranca PostgreSQL y Drizzle Studio:

   ```sh
   docker compose --profile db up -d postgres drizzle-studio
   ```

2. Comprueba que `postgres` está `healthy`:

   ```sh
   docker compose --profile db ps
   ```

3. Comprueba que el esquema está cargado:

   ```sh
   docker compose --profile db exec postgres psql -U atempo -d atempo -c '\dt'
   ```

   No necesitas `psql` en tu ordenador para esto.

4. Abre Drizzle Studio en <https://local.drizzle.studio>. Esa página habla con el servidor del contenedor `drizzle-studio` en <http://localhost:4983>. La primera vez, antes de arrancarlo, ejecuta `docker compose run --rm setup` para instalar las dependencias de `postgres/`.

Si quieres conectarte desde tu ordenador con un cliente propio, usa `localhost:5433` y las credenciales configuradas en `.env`. PostgreSQL 17 comparte `postgres-data` con la API. Si tienes datos de PostgreSQL 16 en el volumen anterior, no lo montes directamente en PostgreSQL 17: haz una copia de seguridad y una migración explícita antes de cambiar de versión.

### Cambiar usuario o contraseña

Configura `ATEMPO_POSTGRES_PASSWORD` en el `.env` ignorado de la raíz; se acepta `POSTGRES_PASSWORD` como alternativa. El usuario y la base son `atempo` por defecto. Compose lee las credenciales para inicializar PostgreSQL y configurar la API.

PostgreSQL aplica el usuario, la contraseña y la base al crear el volumen por primera vez. Cambiar esas variables no modifica un volumen existente; no borres el volumen para actualizar credenciales sin una copia de seguridad.

### Parar

- `docker compose --profile db stop`: para los contenedores y conserva los datos.
- `docker compose --profile db down`: quita los contenedores. Los datos siguen en el volumen.
- Para borrar también los datos, tras `down` lanza `docker volume rm atempo_postgres-data`. La próxima vez Docker crea la base vacía y vuelve a cargar el esquema.

Para instalar PostgreSQL sin Docker, mira [postgres/README.md](postgres/README.md).

## SQLite operativo

Instalación y arranque en el ordenador: [sqlite/README.md](sqlite/README.md). Visor: Datasette en <http://localhost:8001>. Tests: `sh test/run.sh` desde `sqlite/`.

### Con Docker (orquestador)

Necesitas Docker Desktop en marcha, como en [Instalación](#instalación).

Desde la raíz del repositorio:

1. Arranca Datasette. Su servicio `init-db` crea `sqlite/data/operational.sqlite` a partir de `sqlite/schema.sql` solo si el fichero no existe:

   ```sh
   docker compose --profile sqlite up -d datasette
   ```

2. Comprueba que la API responde. Devuelve JSON con las filas de `session`:

   ```sh
   curl http://localhost:8001/operational/session.json
   ```

3. Abre Datasette en <http://localhost:8001> para verlo en el navegador.

Para parar, `docker compose --profile sqlite stop` conserva los datos. `docker compose --profile sqlite down` quita los contenedores, pero no borra el fichero `sqlite/data/operational.sqlite`: para empezar de cero, bórralo a mano. Docker y la versión sin Docker usan el mismo puerto `8001`: no los tengas a la vez.

Para ver cómo instalar `sqlite3` y Datasette sin Docker, mira [sqlite/README.md](sqlite/README.md).

## Blockend

Instalación (una vez) y arranque (cada sesión) en el ordenador: [blockend/README.md](blockend/README.md). Anvil es la cadena (`:8545`). Otterscan es el visor (`:5100`). Tests: `pnpm test` desde `blockend/` (no necesita Anvil).

### Con Docker (orquestador)

Necesitas Docker Desktop en marcha, como en [Instalación](#instalación).

Desde la raíz del repositorio:

1. Arranca Anvil y Otterscan:

   ```sh
   docker compose --profile blockend up -d anvil otterscan
   ```

2. Comprueba que Anvil responde. Devuelve `0x7a69`, que es el chain id 31337:

   ```sh
   curl -s -X POST -H "Content-Type: application/json" --data '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}' http://localhost:8545
   ```

3. Abre Otterscan en <http://localhost:5100> para ver el log.

Para desplegar el contrato de un curso, sigue [blockend/README.md](blockend/README.md). El deploy se lanza en local con pnpm, contra Anvil. Publica la ABI en `blockend/abi/CourseAttendance.json` y el metadata que Otterscan lee en `blockend/sourcify/`. Recarga la dirección del contrato en Otterscan: la pestaña Contract muestra las funciones.

Para parar, `docker compose --profile blockend stop` o `down`. En los dos casos se pierde el libro: Anvil guarda los datos en memoria. Al volver a arrancar hay que desplegar otra vez el contrato. La dirección puede cambiar, así que actualiza `course.contract_address` en PostgreSQL.

## Justificantes con RustFS

Instalación y arranque en el ordenador: [rustfs/README.md](rustfs/README.md). Visor: <http://localhost:9001/rustfs/console/>. Tests: `sh test/run.sh` desde `rustfs/`, con RustFS en `:9000`.

### Con Docker (orquestador)

Necesitas Docker Desktop en marcha, como en [Instalación](#instalación).

Desde la raíz del repositorio:

1. Arranca RustFS y el servicio que crea el bucket `justifications`:

   ```sh
   docker compose up -d rustfs create-bucket
   ```

   `create-bucket` espera a que RustFS esté sano, crea el bucket si no existe y sale. `docker compose up api-rustfs` también lo lanza antes de arrancar la API. Para ver su resultado: `docker compose logs create-bucket`.

2. Comprueba que la API responde:

   ```sh
   curl http://localhost:9000/health
   ```

3. Abre la consola en <http://localhost:9001/rustfs/console/> con `RUSTFS_ACCESS_KEY` y `RUSTFS_SECRET_KEY` de [rustfs/.env.example](rustfs/.env.example), o las que pongas en `.env`.

Para cambiar las credenciales, copia `RUSTFS_ACCESS_KEY` y `RUSTFS_SECRET_KEY` de [rustfs/.env.example](rustfs/.env.example) a tu `.env` de la raíz. Son para desarrollo: cámbialas antes de exponer el puerto 9000 a una red.

Para parar, `docker compose stop rustfs` conserva los datos. Con `down` se quitan los contenedores, y los objetos siguen en el volumen `rustfs-data`. Para borrarlos, tras `down`, lanza `docker volume rm atempo_rustfs-data`.

El modelo de los objetos está en [docs/RUSTFS.md](docs/RUSTFS.md). El README de la carpeta, en [rustfs/README.md](rustfs/README.md).

## Pruebas de almacenes

En el host (Git Bash en Windows). Postgres usa `atempo_schema_test`, no `atempo`. RustFS tiene que estar en `:9000`. Hardhat no necesita Anvil.

```sh
createdb atempo_schema_test && PGDATABASE=atempo_schema_test sh postgres/test/run.sh
sh sqlite/test/run.sh
sh rustfs/test/run.sh
cd blockend && pnpm test
```

Compose, contra instancias efímeras. No usan `postgres-data`, `sqlite/data/operational.sqlite` ni `rustfs-data`:

```sh
docker compose run --rm postgres-test
docker compose run --rm sqlite-test
docker compose run --rm rustfs-test
docker compose run --rm blockend pnpm test
```

`postgres-test`, `sqlite-test` y `rustfs-test` van en el perfil `test`. `blockend pnpm test` usa la red interna de Hardhat, no Anvil. Tras cambiar el `Dockerfile`, `docker compose run --build --rm setup` instala también `blockend/`.

## Escritorio

Las comprobaciones se lanzan en Docker, con las versiones del equipo:

```sh
docker compose run --rm desktop pnpm typecheck
docker compose run --rm desktop pnpm lint
```

La forma recomendada de abrir la ventana de Electron es en tu ordenador. Para eso necesitas pnpm 10.33.0 en tu ordenador (`npm install --global pnpm@10.33.0`) e instalar allí sus dependencias, aparte de las de Docker:

```sh
cd desktop
pnpm install
pnpm dev
```

`pnpm typecheck` comprueba los tipos. `pnpm run test:visual` construye la app de escritorio y la web y ejecuta las pruebas de Playwright con Electron oculto en macOS. Se lanza en tu ordenador, no en Docker. Antes de la suite se comprueba el arnés con el [smoke de escritorio](desktop/README.md#visual-test).

Las pruebas Electron usan `tests/helpers/electron.ts` para ejecutar el main, preload y renderer construidos con las ventanas nativas ocultas. El arnés funciona en macOS y aborta en otras plataformas. Instala guardas antes de cargar el main, comprueba visibilidad y foco nativos y vigila el PID en primer plano desde antes del arranque hasta el cierre. Conserva las auditorías en el directorio temporal `atempo-hidden-*` indicado en la salida. El arranque normal con `pnpm dev` no cambia.

Antes de las suites, es obligatorio construir sin abrir la app y pasar el smoke oculto, sin reintentos:

```sh
pnpm exec electron-vite build
pnpm exec playwright test tests/hidden-electron.spec.ts --workers=1 --retries=0 --timeout=30000 --global-timeout=45000
```

El helper comprueba la fuente y el build antes de lanzar Electron. Si falla una guarda, la observación de macOS o el smoke, el arnés aborta y cierra sus procesos; las suites quedan bloqueadas. No hay alternativa con ventanas visibles.

Tras pasar el smoke, construir Storybook desde `docs/storybook` con `pnpm build-storybook` y ejecutar las suites desde `desktop`:

```sh
pnpm run test:visual --workers=1 --retries=0 --global-timeout=300000 --update-snapshots=none
```

La suite del sistema visual sirve `docs/storybook/storybook-static` en `http://127.0.0.1:6006` y lo cierra al terminar, aunque falle. Necesita las dependencias de `docs/storybook/` instaladas en tu ordenador (`pnpm install` en esa carpeta), no solo en Docker, y el puerto 6006 libre: si tienes Storybook en Docker, páralo antes con `docker compose stop storybook`.

Cada pull request a `staging` pasa lint, typecheck y el build de Storybook en GitHub Actions ([code-check.yml](.github/workflows/code-check.yml)), en cada paquete que cambia y en los que lo instalan con `file:` (si cambia `ui/`, también `web/`, `desktop/` y `docs/storybook/`). Un paquete es cualquier carpeta con un `pnpm-lock.yaml`, así que uno nuevo entra solo. Si el paquete tiene el script `test:ci` (sus tests que no necesitan Docker), el job también lo ejecuta, sin tocar el workflow. Si cambia `desktop/`, `web/` o algo compartido (`.github/`, `Dockerfile`, `docker-compose.yml`), el job `admin-tests` instala Chromium y ejecuta los tests de administración de desktop con Playwright, sin abrir Electron (`playwright.admin.config.ts`, un solo worker, sin reintentos ni snapshots nuevos). Si no cambia ninguno, el job se salta y «Code: check / ci» pasa igual. Si una comprobación o esos tests fallan, «Code: check / ci» queda en rojo.

### Ventana de Electron desde Docker (experimental)

`desktop-gui` construye la app dentro de Docker y abre su ventana en tu pantalla, a través del servidor X11 de tu ordenador. Es más lenta que `pnpm dev` en el ordenador: no usa la GPU y no recarga al editar. Solo está probada en macOS.

En macOS, una sola vez:

1. Instala XQuartz: `brew install --cask xquartz`, desde una terminal donde puedas escribir tu contraseña.
2. Abre XQuartz. En Ajustes → Seguridad, activa «Permitir conexiones de clientes de red». Cierra XQuartz y ábrelo otra vez.

Cada vez que abras XQuartz, deja entrar a Docker y arranca la app:

```sh
/opt/X11/bin/xhost +localhost
docker compose up desktop-gui
```

Para pararla, `Ctrl+C`. Al terminar, `/opt/X11/bin/xhost -localhost` vuelve a cerrar la pantalla.

En Linux o Windows con WSL2, cambia la pantalla con `ATEMPO_DISPLAY`. Por ejemplo, `ATEMPO_DISPLAY=:0 docker compose up desktop-gui`, además de montar el socket de X11 de tu sistema. Está sin probar.

## Guía visual

```sh
docker compose up storybook
```

Storybook queda en <http://localhost:6006>. Abre en el tema `atempo-oscuro`. La barra de Storybook cambia a `atempo-claro`. Para pararlo, `Ctrl+C` o `docker compose stop storybook`.

El markdown para los agentes se genera en [docs/guia](docs/guia/README.md) y no se sube a git. Si cambia Storybook, desde la raíz:

```sh
docker compose run --rm storybook pnpm guide
```

Ese comando es obligatorio: sin él, el markdown se queda desfasado. No se edita `docs/guia/` a mano.

## SDK

Paquete `atempo-sdk` en `sdk/`: lógica de dominio, sin HTTP. Tras `docker compose run --rm setup`, las comprobaciones van en el volumen Linux del paquete:

```sh
docker compose run --rm sdk pnpm typecheck
docker compose run --rm sdk pnpm lint
docker compose run --rm sdk pnpm test
docker compose run --rm sdk pnpm build
```

Si `setup` aún no ha instalado `sdk/`, basta con `docker compose run --rm sdk pnpm install --frozen-lockfile` (y `pnpm build` si hace falta). Más contexto en [sdk/README.md](sdk/README.md) y [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## UI

Paquete `atempo-ui` en `ui/`: componentes React compartidos por las apps y por Storybook. Se publica como código TypeScript, sin compilar, y `react` es `peerDependency`: cada app lo instala con `file:../ui` (Storybook, con `file:../../ui`) y lo compila con su propio React. Cada app añade `@source` de `ui/src` a su CSS para que Tailwind genere sus clases, e importa por ruta relativa `ui/src/styles/tokens.css` y `ui/src/styles/components.css`, que traen los tokens, los dos temas, las fuentes y las reglas de los controles.

pnpm copia el paquete al instalar. Tras cambiar `ui/`, vuelve a instalar la app que lo usa (`pnpm install` en `desktop/`, o `docker compose run --rm storybook pnpm install`) para que vea el cambio. Las comprobaciones van en el volumen Linux del paquete:

```sh
docker compose run --rm ui pnpm typecheck
docker compose run --rm ui pnpm lint
docker compose run --rm ui pnpm test
```

## API-router

Para usar Compose directamente, añade un valor aleatorio propio para `ATEMPO_ADMIN_STATE_TOKEN` en el `.env` local. El router y la API PostgreSQL reciben el mismo valor. `setup` compila la SDK y prepara el entorno virtual de `api-sqlite`. La instalación con `--force` actualiza la copia de la SDK que usa el router si su volumen ya existía.

```sh
docker compose run --rm setup
docker compose run --rm --no-deps api-router pnpm install --frozen-lockfile --force
docker compose up api-router api-postgresql
```

El router queda en <http://localhost:3000>. `GET /health` debe devolver `{ "status": "ok" }` y la documentación interactiva está en <http://localhost:3000/docs>. Compose arranca `api-sqlite` como dependencia del router y activa `API_MOCK=true` para servir los ocho endpoints del contrato API v1 que usa Hoy, `POST /check-ins`, `POST /check-ins/receipt` y el historial autenticado `GET /students/me/attendances`. El curso y los alumnos son de ejemplo. Las sesiones y sus asistencias persisten en SQLite.

El servicio `api-router` del proyecto `atempo` monta `./api-router` y `./sdk`, usa `file:../sdk` y recibe `API_POSTGRESQL_URL`, `API_SQLITE_URL`, `ATEMPO_ADMIN_STATE_TOKEN`, `GROQ_API_KEY` y `GROQ_MODEL`. Compose pasa esas variables sin montar el `.env` de la raíz. `POST /trends` usa `GROQ_API_KEY` para detectar tendencias de asistencia y responde 502 `AI_UNAVAILABLE` si falta la clave. Cuando `GROQ_MODEL` está vacío, el router usa el modelo de `api-router/src/config/groq.config.ts`. Las variables de Groq figuran en `api-router/.env.example`. La clave solo vive en el servidor. Para parar el router, pulsa `Ctrl+C` o ejecuta `docker compose stop api-router`.

Las comprobaciones se lanzan en Docker:

```sh
docker compose run --rm api-router pnpm typecheck
docker compose run --rm api-router pnpm lint
docker compose run --rm api-router pnpm test
docker compose run --rm api-router pnpm test:ci
docker compose run --rm api-router pnpm build
```

Más detalle en [api-router/README.md](api-router/README.md).

## API-postgresql

Desde la raíz, inicia la API y el servicio PostgreSQL compartido:

```sh
docker compose up api-postgresql
```

La API queda en <http://localhost:3001> y PostgreSQL en <http://localhost:5433> desde el ordenador; dentro de Compose, la API se conecta a `postgres:5432`. `GET /health` confirma la conexión y Swagger está en `/docs`. El volumen compartido `postgres-data` conserva la base operativa y el directorio de administración. Compose aplica la migración del directorio antes de arrancar la API. Ejecuta cada comprobación por separado, por ejemplo `docker compose run --rm api-postgresql pnpm test`. Más detalle en [api-postgresql/README.md](api-postgresql/README.md).

## API-sqlite

`api-sqlite/` es el servicio de persistencia local que usa la SDK para las sesiones y asistencias del panel por HTTP. Delega el health y el acceso a la base en `data-access/sqlite/`. Su SQLite es independiente de la base local de Electron y del fichero operativo de `sqlite/`.

Para usar el servicio en Docker, primero ejecuta `docker compose run --rm setup` y después:

```sh
docker compose up api-sqlite
```

La API queda en <http://127.0.0.1:3002>. `/docs` y `/docs-json` documentan el health. Su entorno virtual Linux y la base SQLite persisten en volúmenes separados. Para ejecutar sus pruebas en el contenedor:

```sh
docker compose run --rm api-sqlite /work/api-sqlite/.venv/bin/python -m unittest discover -s tests -v
```

También puedes ejecutarla localmente desde `api-sqlite/`: crea un entorno virtual, instala en una sola orden `../errors/python`, `../data-access/sqlite` y el propio paquete, editables (no están en PyPI, y `pip install -e .` solo no los encuentra), define `SQLITE_DATABASE_URL` y arranca:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ../errors/python -e ../data-access/sqlite -e .
$env:SQLITE_DATABASE_URL = "sqlite:///./api-sqlite.sqlite"
python -m api_sqlite
```

En macOS/Linux usa `python3 -m venv .venv`, `source .venv/bin/activate`, la misma orden `python -m pip`, `export SQLITE_DATABASE_URL=sqlite:///./api-sqlite.sqlite` y `python -m api_sqlite`. El servicio escucha en `http://127.0.0.1:3002`; `PORT` cambia el puerto. `SQLITE_DATABASE_URL` no tiene valor por defecto: sin ella, el health responde `503`.

`GET /health` llama a `check()` de `data-access/sqlite` y responde `{ "status": "ok" }` si SQLite puede leer el catálogo principal de la base. Si no, responde `503` y deja en el log una línea `ERROR` con `código <id>`, sin el mensaje del error ni la URL; el detalle está en el [README de `api-sqlite`](api-sqlite/README.md#health-y-swagger). Swagger UI está en <http://localhost:3002/docs> y el documento JSON en <http://localhost:3002/docs-json>. No se anuncia cuerpo para el GET. Si se envía JSON, solo se acepta `{}`; campos extra producen `400` antes del acceso a SQLite.

Más detalle en [api-sqlite/README.md](api-sqlite/README.md).

## API-rustfs

Desde la raíz, inicia Express, RustFS y `create-bucket`:

```sh
docker compose up api-rustfs
```

La API queda en <http://localhost:3003>; RustFS está disponible en los puertos S3 `9000` y consola `9001` desde el ordenador, y la API se conecta a `rustfs:9000` dentro de Compose. Compose arranca la API cuando `create-bucket` ha creado el bucket `justifications`; si `create-bucket` falla, la API no arranca. El volumen compartido `rustfs-data` conserva los objetos. `/health` comprueba RustFS y el bucket con `check()` de `data-access/rustfs/`: responde 200 si están bien y 503 si fallan. Swagger está en `/docs/`. Las pruebas se ejecutan en Docker con `docker compose run --rm api-rustfs pnpm test`; typecheck, lint y build usan el mismo patrón. Más detalle en [api-rustfs/README.md](api-rustfs/README.md).

## Dominio RustFS

`data-access/rustfs/` es el SDK TypeScript de justificantes (`@atempo/data-access-rustfs`). `api-rustfs/` lo enlaza, así que `setup` y el servicio `api-rustfs` lo instalan en el volumen `data-access-rustfs-node-modules`. Para probarlo, se instala en el ordenador:

```sh
cd data-access/rustfs
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
```

`pnpm test` sustituye el driver S3: RustFS no tiene que estar en marcha. Más detalle en [data-access/README.md](data-access/README.md) y [data-access/rustfs/README.md](data-access/rustfs/README.md).

Las cuatro APIs pueden iniciarse juntas con `docker compose up api-router api-postgresql api-sqlite api-rustfs`; Compose inicia PostgreSQL, RustFS y `create-bucket` como dependencias. `docker compose up` sin nombres de servicio también arranca `rustfs` y `create-bucket`. El workflow `.github/workflows/workstation-test.yml` valida setup, pruebas, HTTP y persistencia en un runner Ubuntu al abrir o actualizar una pull request hacia `staging`, sin secretos y con permisos de solo lectura. También ejecuta el paso «Check blockend» (`docker compose run --rm blockend pnpm test`), entre «Check Node APIs» y «Check SQLite API». Esos tests usan la red interna de Hardhat, así que el workflow no arranca Anvil.

## Avisos opcionales de PR en Discord

El workflow `Discord: publish notice` (`.github/workflows/discord-pr-publish.yml`) publica los avisos desde `main`. Se dispara cuando terminan en `success` `PR: check rules` (PR dirigidas a `staging`) o `Discord: capture confirmation` (comentarios de asociación), y usa la acción `.github/actions/discord-pr-notifications`. No ejecuta código de la PR. APM no instala estos workflows ni los incorpora a los pasos de los agentes.

El publicador necesita el artefacto `discord-pr-number`, que contiene solo el número de la PR. `PR: check rules` (`.github/workflows/pr-check-rules.yml`) lo sube al final de su job, después de comprobar la PR; `Discord: capture confirmation` sube el suyo con `/discord-map`. Este repositorio no usa el `discord-pr-trigger.yml` del paquete `delivery-workflow`: su función la cumple `PR: check rules`. No lo copies a `.github/workflows/`, para que el artefacto tenga un solo origen en los eventos de PR.

Al solicitar al menos dos revisores, el bot publica una línea separadora, el repositorio, el título de la PR, los revisores y el enlace. No incluye el cuerpo de la PR. Muestra los logins de GitHub aunque no encuentre sus cuentas de Discord, y menciona únicamente a quienes tengan una asociación verificada.

Un administrador puede configurar una vez la variable opcional `DISCORD_USER_MAP` en el entorno protegido `discord-pr-notifications`, con un JSON como `{"login-github":"ID_DE_DISCORD"}` y un ID numérico real en lugar del marcador. Esta asociación fija tiene prioridad, no caduca y se comprueba contra los miembros del servidor antes de mencionar. Para el resto se conserva la caché cifrada de 48 horas; la búsqueda automática acepta diferencias de mayúsculas en el nombre de usuario de Discord.

El log de la acción registra una línea por cada revisor sin mención, con el prefijo `Reviewer without Discord mention:`, su login y el motivo (`no unique exact match` o `confirmation is not a unique guild member`). Cuando varios revisores resuelven al mismo usuario de Discord, registra una sola línea por incidencia con los logins de todos los implicados, separados por coma, y el motivo `multiple reviewers resolve to the same Discord user`. Un login con saltos de línea o caracteres de control se escribe en una sola línea. El log no incluye IDs de Discord ni tokens. Un revisor sin mención no bloquea el aviso: sale con su login en texto plano y «sin mención de Discord».

Para confirmar una asociación que falte, el autor de la PR o un miembro autorizado del repositorio puede dejar este comentario en la PR:

```text
/discord-map LOGIN_GITHUB ID_DISCORD
```

Reemplaza los valores por el login exacto del revisor solicitado y su ID numérico de Discord. Para copiar el ID, activa el modo desarrollador de Discord, abre el menú del usuario y selecciona **Copiar ID de usuario**. El workflow valida que la persona sea revisora y que el ID pertenezca al servidor antes de guardar la asociación y enviar una mención adicional. El comentario queda visible en la PR; no incluyas tokens ni claves.

## Documentación

| Documento | Para qué |
| --- | --- |
| [principles.md](principles.md) | Visión, usuarios, pantallas y decisiones de producto. |
| [docs/CONSTITUTION.md](docs/CONSTITUTION.md) | Lo que ya está decidido para construir. |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Las tres capas del escritorio y el entorno de instalación. |
| [docs/STYLE.md](docs/STYLE.md) | Temas y enlace a la guía visual. |
| [docs/guia](docs/guia/README.md) | Markdown generado desde Storybook. No se versiona. |
| [docs/TREE.md](docs/TREE.md) | Carpetas de `desktop/`, `api-router/`, `sdk/`, `ui/`, las APIs de persistencia y los almacenes. |
| [docs/POSTGRES.md](docs/POSTGRES.md) | Modelo del core PostgreSQL. |
| [docs/SQLITE.md](docs/SQLITE.md) | Modelo del SQLite operativo. |
| [docs/RUSTFS.md](docs/RUSTFS.md) | Modelo del bucket de justificantes. |
| [docs/BLOCKEND.md](docs/BLOCKEND.md) | Modelo de Anvil, Hardhat y el contrato. |
| [permanent-data.md](permanent-data.md) | Enlaces entre las cuatro bases. |
| [AGENTS.md](AGENTS.md) | Cómo se trabaja una spec. |
| [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) | Cómo contribuir: issues, ramas, commits y pull requests. |
