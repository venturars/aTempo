# PostgreSQL core

Tablas permanentes de aTempo: `organization`, `person`, `course`, `person_course`, `role` y `person_role`. El modelo está en [docs/POSTGRES.md](../docs/POSTGRES.md).

Esta carpeta no habla con el escritorio ni con el API-router. Se consulta con `psql` o con un cliente visual, por ejemplo Drizzle Studio ([Visor: Drizzle Studio](#visor-drizzle-studio)). Compose orquesta el mismo PostgreSQL. Pasos: [Con Docker](#con-docker).

El esquema está en `init/01_schema.sql`. Una base ya creada no vuelve a ejecutar esa carpeta: los índices `lower(email)`, `lower(contract_address)`, `lower(tax_id)` y `lower(identification_document)` se aplican con `psql -d atempo -f init/02_unique_lower.sql`. Ese script falla si ya hay duplicados que solo se diferencian en mayúsculas.

Los intentos de alta usan además la tabla interna `signup_attempt`, creada por `init/05_signup_attempts.sql`. En Compose, `postgres-admin-migration` la aplica antes de iniciar `api-postgresql`; para una instalación nativa, aplícala junto a las migraciones del directorio como indica [Configuración](../docs/POSTGRES.md#configuración). La API elimina los intentos caducados al arrancar y cada minuto mientras está disponible. Conserva la base y las copias de seguridad en infraestructura privada.

## Con Docker

Necesitas Docker Desktop en marcha y el `.env` de la raíz, como en [Instalación](../README.md#instalación). `postgres` no tiene perfil, para que las APIs puedan arrancarlo como dependencia. `drizzle-studio` está en el perfil `db`.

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

## Pruebas

Las pruebas de esquema usan una base aparte, nunca la base `atempo` de desarrollo.

### Con Compose

El servidor `postgres-test-db` y el cliente `postgres-test` usan la misma imagen que desarrollo, `postgres:17.12-trixie`. El servidor carga `postgres/init/` al arrancar y guarda los datos en un `tmpfs` que se vacía al detenerlo.

Desde la raíz del repositorio, con las dependencias de la API instaladas según la [guía de instalación](../README.md#instalación), ejecuta las dos suites en este orden.

```sh
docker compose run --rm postgres-test
docker compose run --rm --no-deps api-postgresql pnpm test:db
docker compose --profile test stop postgres-test-db
```

`postgres-test` y `postgres-test-db` van en el perfil `test` y no usan el volumen `postgres-data`. El primer comando arranca `postgres-test-db` y comprueba las tablas, los índices, los roles y las restricciones. El segundo prueba las rutas de la API contra esa misma base en `postgres-test-db:5432`. La opción `--no-deps` evita arrancar el servicio `postgres` de desarrollo.

### Con una instalación local

Desde la carpeta `postgres/` (en Windows, con Git Bash), crea una base dedicada al esquema de prueba.

```sh
createdb atempo_schema_test
PGDATABASE=atempo_schema_test sh test/run.sh
```

Windows:

```sh
createdb -U postgres atempo_schema_test
PGDATABASE=atempo_schema_test PGUSER=postgres sh test/run.sh
```

## Con PostgreSQL

Necesitas PostgreSQL en tu ordenador. Si ya lo tienes, salta a [Pasos](#pasos).

### ¿Ya tienes PostgreSQL?

Comprueba si `psql` está instalado:

```sh
psql --version
```

Si sale una versión (por ejemplo, `psql (PostgreSQL) 16.x`), ya lo tienes: no instales nada y ve a [Pasos](#pasos). Si el comando no existe, instálalo con la sección de tu sistema.

### Instalar (solo si no lo tienes)

**macOS**, con [Homebrew](https://brew.sh):

```sh
brew install postgresql@16
brew services start postgresql@16
```

Homebrew no pone las herramientas en el `PATH`. Para usar `psql` y `createdb`, añade esta línea a tu `~/.zshrc` y abre una terminal nueva:

```sh
export PATH="$(brew --prefix)/opt/postgresql@16/bin:$PATH"
```

**Linux**, en Debian o Ubuntu:

```sh
sudo apt update
sudo apt install postgresql
sudo -u postgres createuser --superuser "$USER"
```

El servicio arranca solo. El último comando crea un usuario de PostgreSQL con tu mismo nombre, para que `createdb` funcione sin contraseña. En otras distribuciones, mira las [instrucciones oficiales](https://www.postgresql.org/download/linux/).

**Windows**: descarga el instalador de [postgresql.org/download/windows](https://www.postgresql.org/download/windows/). Deja marcada la opción «Command Line Tools» para tener `psql` y `createdb` en el `PATH`. Anota la contraseña que pongas al usuario `postgres`: los comandos la pedirán. El puerto por defecto es el `5432`.

### Pasos

Desde esta carpeta, `postgres/`:

```sh
createdb atempo
psql -d atempo -f init/01_schema.sql
psql -d atempo -c '\dt'
```

En Windows, el usuario es `postgres`:

```sh
createdb -U postgres atempo
psql -U postgres -d atempo -f init/01_schema.sql
```

Si `createdb` dice que la base ya existe, bórrala con `dropdb atempo` (en Windows, `dropdb -U postgres atempo`) y repite los pasos.

Para conectarte: `psql -d atempo`.

Para parar el servidor:

- macOS: `brew services stop postgresql@16`
- Linux: `sudo systemctl stop postgresql`
- Windows: desde el instalador o la aplicación «Servicios», para el servicio de PostgreSQL.

## Visor: Drizzle Studio

Drizzle Studio es una interfaz de navegador para ver las tablas de la base. Corre en tu ordenador, no pide cuenta y lee la base que pongas en `DATABASE_URL`. Necesitas Node 24, el mismo que pide el resto del repositorio, y la base `atempo` de los [pasos](#pasos).

### Instalar las dependencias

Una sola vez, desde `postgres/`:

```sh
pnpm install
```

Necesitas pnpm instalado en tu ordenador. Cualquier versión reciente sirve: al estar en esta carpeta, pnpm usa la versión que fija `package.json` (10.33.0).

### Arrancar

macOS y Linux, con la base local de esta guía:

```sh
pnpm studio
```

Si tu usuario de PostgreSQL necesita contraseña o es otro, define la conexión antes del comando:

```sh
DATABASE_URL="postgres://usuario:CONTRASENA@localhost:5432/atempo" pnpm studio
```

Windows, en PowerShell:

```powershell
$env:DATABASE_URL="postgres://postgres:CONTRASENA@localhost:5432/atempo"
pnpm studio
```

Cuando arranca, imprime `Drizzle Studio is up and running on https://local.drizzle.studio`. Abre esa dirección en el navegador. La página se carga desde `local.drizzle.studio`, y habla con un servidor que corre en tu ordenador, en `127.0.0.1:4983`. El script fija `--host 127.0.0.1`, así que otros equipos de la red no pueden conectarse a esa base.

Para parar, pulsa `Ctrl+C` en la terminal. Si el puerto 4983 está ocupado, usa otro con `pnpm studio --port 4984`.

La configuración está en [drizzle.config.ts](drizzle.config.ts). Si no defines `DATABASE_URL`, usa `POSTGRES_USER`, `POSTGRES_PASSWORD` y `POSTGRES_HOST` cuando están; si no, `postgres://localhost:5432/atempo`.
