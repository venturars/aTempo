# api-postgresql

Servicio de persistencia con NestJS y TypeScript. La administración web llega a este servicio a través del router y `atempo-sdk`. El servicio transforma HTTP y delega en `data-access/postgres`, que ejecuta las consultas en PostgreSQL.

Expone `GET /health`, los listados `GET /person`, `GET /course`, `GET /organization`, `GET /person-role` y `GET /person-course`, `POST /person-role`, `GET /organization/:id`, `POST /organization`, `PATCH /organization/:id`, `DELETE /organization/:id`, `GET /person/:id`, `POST /person`, `PATCH /person/:id`, `DELETE /person/:id`, `GET /course/:id`, `POST /course`, `PATCH /course/:id`, `DELETE /course/:id`, `POST /person-course` y `DELETE /person-course/:personId/:courseId`. Cada listado consulta su tabla del esquema core (#32), `GET /person/:id` devuelve una fila por UUID, `GET /organization/:id` devuelve una organización por UUID, las rutas de escritura de organización la dan de alta con su administrador, la cambian y la borran en cascada, las rutas de escritura de persona dan de alta, cambian y borran una persona, el POST de rol asigna un rol, el POST de matrícula inserta una fila de `person_course` y su DELETE la borra. El servicio necesita `DATABASE_URL`: sin ella arranca y sirve Swagger, pero las rutas de datos y `/health` responden **503** y el log dice que falta. El escritorio no llama a este servicio.

## Acceso a datos

Todas las rutas delegan en [`data-access/postgres`](../data-access/postgres/README.md). Cada módulo declara un contrato como clase abstracta, `src/postgres/<módulo>/` lo implementa con el paquete y el módulo Nest los conecta. Los controllers no capturan errores: `DomainErrorFilter` responde 400, 404, 409 o 503 y registra el tipo y el código de la causa de cada 503 que decide. `/health` conserva su cuerpo y también registra la causa.

Solo un `student` o un `teacher` se matricula en un curso: otra persona recibe **409**.

## Roles

`GET /person-role` y `POST /person-role` delegan en [`data-access/postgres`](../data-access/postgres/README.md) y siguen sus reglas: `organization_admin` está protegido y `student` es exclusivo. Los roles no se quitan: una persona siempre conserva el suyo. Los códigos de respuesta están en [Probar con Swagger](#probar-con-swagger).

## Cursos

`GET /course`, `GET /course/:id`, `POST /course`, `PATCH /course/:id` y `DELETE /course/:id` delegan en [`data-access/postgres`](../data-access/postgres/README.md) y siguen sus reglas:

- `start_at` y `end_at` se escriben como `AAAA-MM-DDTHH:MM`, con segundos opcionales, seguido de `Z` o de un desfase `±HH:MM`, y salen en ISO UTC. `end_at` es posterior a `start_at`. Si no, **400**. Otros formatos que PostgreSQL admite, como `+0100`, `+01` o un espacio en lugar de `T`, también responden **400**.
- Un `PATCH` sin cambios responde **400**, exista o no el curso. Cuenta como sin cambios un cuerpo vacío o con solo campos que el servicio ignora, como `organization_id`.
- `contract_address` se guarda en minúsculas. Un `PATCH` de cualquier campo pasa también a minúsculas la dirección ya guardada.
- Siglas repetidas en la organización o dirección de contrato repetida: **409**. Organización o curso que no existen: **404**. Un alta con una organización que no existe responde **404** aunque la dirección esté repetida.
- `DELETE` borra el curso y sus matrículas.
- Si la base falla, **503** y el log registra el tipo y el código de la causa, o `cierre inesperado` si la conexión se cerró sin aviso ([registro de fallos](../docs/ARCHITECTURE.md#registro-de-fallos)).

Para dar de alta un curso hace falta una organización. Créala con `POST /organization` (ver [Organizaciones](#organizaciones)) y usa su `id` como `organization_id`.

El servicio enlaza `data-access/postgres/` y `errors/node/`, que se leen desde su `dist/`. `pnpm install` los instala y compila con el script `prepare`. `pnpm dev` no los recompila: tras cambiarlos, ejecuta `docker compose run --rm api-postgresql pnpm install` y reinicia el servicio.

## Organizaciones

`GET /organization/:id`, `POST /organization`, `PATCH /organization/:id` y `DELETE /organization/:id` delegan en [`data-access/postgres`](../data-access/postgres/README.md), que aplica sus reglas. Los DTO (`create-organization.dto.ts` y `patch-organization.dto.ts`) validan solo la forma; el resto llega como **400**, **404**, **409** o **503** por `DomainErrorFilter`.

- **Detalle:** `GET /organization/:id` responde **200** con `id`, `name` y `tax_id`, o **404** si no existe. Un `id` que no es UUID responde **400**.
- **Alta:** `POST /organization` crea la organización y su administrador en una sola operación y responde **201** con `organization` (`id`, `name`, `tax_id`) y `admin` (las siete columnas de persona). El cuerpo trae `name`, `tax_id` y `admin`; `admin` trae `identification_document`, `email`, `first_name` y `last_name`, y puede traer `birth_date` y `phone` (texto o `null`; si faltan, se guardan como `null`). Un `admin` ausente, `null` o que no es un objeto, un obligatorio ausente o vacío, o un `birth_date` que no es `AAAA-MM-DD`, responde **400** y no crea nada. Es la única ruta que asigna el rol `organization_admin`.
- **Cambio:** `PATCH /organization/:id` cambia solo `name` y `tax_id`, deja intacto el campo ausente y responde **200** con la organización. Un cuerpo vacío, con solo campos que el servicio ignora (como `id`), o con `name` o `tax_id` vacío o `null`, responde **400**, exista o no la organización. Con un cambio válido sobre una organización inexistente, **404**.
- **Reglas del paquete:** el email del administrador se guarda recortado y en minúsculas. Un `tax_id`, un documento o un email repetido, aunque cambien las mayúsculas, responde **409** y no crea ni cambia nada: ni la organización, ni la persona, ni el rol. El `id` del cuerpo se descarta (whitelist), no se rechaza.
- **Borrado:** `DELETE /organization/:id` responde **204** y borra, en una sola transacción, la organización, sus cursos y las matrículas de esos cursos. Si falla a medias, no borra nada. Las personas no se borran. El administrador queda en la base con el rol `organization_admin`, así que `DELETE /person/:id` de ese administrador responde **409**. Una organización que no existe responde **404**.
- Si la base falla o falta `DATABASE_URL`, **503**. Ni los logs ni los cuerpos de error repiten datos de la organización ni del administrador.

## Personas

`POST /person`, `PATCH /person/:id` y `DELETE /person/:id` delegan en [`data-access/postgres`](../data-access/postgres/README.md), que aplica sus reglas. El DTO (`create-person.dto.ts` y `patch-person.dto.ts`) valida solo la forma; el resto lo aplica el paquete y llega como **400**, **404**, **409** o **503** por `DomainErrorFilter`.

- **Forma (DTO):** `identification_document`, `email`, `first_name` y `last_name` son texto obligatorio; `birth_date` y `phone` son texto o `null`. `identification_document`, `first_name` y `last_name` se recortan y no pueden quedar vacíos; `phone` no se toca. El `id` de ruta tiene que ser un UUID. Cualquier fallo de forma responde **400** de `ValidationPipe`. El `id` del cuerpo se descarta (whitelist), no se rechaza.
- **Alta:** `POST /person` responde **201** con las siete columnas. Los `birth_date` y `phone` que faltan se guardan como `null`. No crea rol ni matrícula.
- **Cambio:** `PATCH /person/:id` solo envía los campos recibidos y responde **200** con las siete columnas. `birth_date` y `phone` admiten `null`; los obligatorios no. Un cuerpo vacío, o con solo campos que el servicio ignora, responde **400**, exista o no la persona.
- **Reglas del paquete:** `birth_date` tiene el formato `AAAA-MM-DD` y existe en el calendario; si no, **400**. El email se guarda recortado y en minúsculas, y un `PATCH` de cualquier campo pasa también a minúsculas el email ya guardado. Un email o un documento repetido, aunque cambien las mayúsculas, responde **409** y no escribe nada. Una persona que no existe responde **404**.
- **Borrado:** `DELETE /person/:id` responde **204** y borra la persona con sus roles y matrículas. Si es `organization_admin`, o es `teacher` y está en algún curso, responde **409** y no borra nada.
- Si la base falla, **503** y el log registra el tipo y el código de la causa. Ni los logs ni los cuerpos de error repiten datos de la persona.

Una persona guardada con el nombre vacío, escribiendo directamente en la base, hace que su `PATCH` responda **400**.

## Directorio de administración

La ruta `/internal/admin-directory-state` sirve tres métodos sobre la misma revisión y los mismos registros de PostgreSQL.

- `GET` devuelve `{revision,state}` de una lectura coherente. El formato v1 por defecto incluye `organizations`, `people`, `courses`, `enrollments`, `planningCourses` y `sessions`. Omite la `version` de los cursos de planificación y las sesiones, y la colección `planningCourseReceipts`. Con `?format=2`, el estado incluye los recibos, la versión de cada curso de planificación y la versión de las sesiones que ya la tienen guardada. La SDK interpreta una sesión histórica sin versión como versión 1. Una base sin escrituras devuelve `{revision:0,state:null}`.
- `PUT` acepta `{revision,state}` en formato v1. Traduce el reemplazo a filas en una transacción y conserva los recibos. Los cursos de planificación y las sesiones que siguen iguales conservan su versión. Si cambia uno de esos registros, avanza su versión vigente en la misma transacción, a partir de la versión efectiva 1 para una fila histórica sin versión. Los registros nuevos de esas colecciones empiezan en versión 1.
- `PATCH` acepta `{revision,changes}` y es la ruta de escritura de la SDK. `changes` admite altas y actualizaciones en `upserts`, bajas por clave en `deletes`, bajas por curso o persona en `deleteByParent` y lotes de sesiones con campos compartidos en `sessionBatch`.

Una fila de `people` puede llevar `invitation` con `tokenDigest`, `email`, `role`, `expiresAt` y `consumedAt`. La huella SHA‑256 es de 64 caracteres hexadecimales en minúsculas. El correo está normalizado y el rol es `student` o `teacher`. Las fechas usan ISO UTC. Con `consumedAt: null`, el correo y el rol coinciden con la ficha pendiente. Al canjear, la misma fila guarda la ficha activa y la fecha de consumo, anterior a la caducidad. La API sigue aceptando filas sin `invitation`.

`PUT` y `PATCH` confirman los registros y la nueva revisión juntos y responden 204. Si la revisión está obsoleta, responden 409 y conservan el estado vigente. La SDK vuelve a leer y reintenta ante ese conflicto. El límite del cuerpo es de 10 MiB por petición.

Los tres métodos requieren `Authorization: Bearer` con el valor de `ATEMPO_ADMIN_STATE_TOKEN` y quedan fuera de Swagger. Una credencial incorrecta devuelve 401. Una credencial sin configurar o la base no disponible devuelven 503. Mantén el servicio y sus copias de seguridad en infraestructura privada.

## Intentos de alta

`POST /internal/signup-attempt` gestiona las reservas, confirmaciones y liberaciones de los intentos de alta en PostgreSQL. Requiere el mismo `ATEMPO_ADMIN_STATE_TOKEN` que el directorio y no está en Swagger. Guarda huellas de la clave y del correo, el identificador de cuenta confirmado y el estado de reserva; no guarda contraseñas ni tokens. La reserva es atómica entre instancias. Los registros caducan a los 30 minutos: la API borra los caducados al arrancar y después cada minuto, incluso sin tráfico de alta; si la base falla, vuelve a intentarlo en el siguiente barrido. Mantén la base y sus copias de seguridad en infraestructura privada.

Tras un rechazo definitivo de contraseña o un 429 de Auth0, o si falta la configuración antes de enviar el alta, el router puede pedir que se descarte la reserva. La operación solo elimina un intento sin cuenta confirmada cuando coinciden la clave, el correo y la reserva activa de esa ejecución. Si no coinciden o la reserva ha caducado, no elimina el registro; tampoco descarta el estado de un resultado incierto.

## Arranque

### Docker Compose

Después de `docker compose run --rm setup`, desde la raíz del repositorio ejecuta `docker compose up api-postgresql` para iniciar esta API y PostgreSQL. Compose espera a que PostgreSQL supere su healthcheck y a que `postgres-admin-migration` aplique `03_admin_directory_state.sql`, `04_admin_directory_records.sql` y `05_signup_attempts.sql`. La API queda en <http://localhost:3001> y solo se publica en `127.0.0.1`. PostgreSQL escucha en `localhost:5433` desde el ordenador y en `postgres:5432` desde Compose. El volumen compartido `postgres-data` conserva los datos al recrear contenedores. Para pasar un volumen de PostgreSQL 16 a 17.12, haz una copia de seguridad y una migración explícita antes de cambiar de versión.

Si actualizas una instalación con el directorio v1, detén sus instancias antiguas de esta API antes de migrar. Sigue el orden de arranque descrito para volver a recibir tráfico. [Migración del directorio](../docs/POSTGRES.md#configuración)

La base usa el usuario `atempo` y requiere `ATEMPO_POSTGRES_PASSWORD` en el `.env` ignorado de la raíz; `POSTGRES_PASSWORD` sirve como alternativa. En Git Bash, genera una contraseña aleatoria hexadecimal de 64 caracteres y añádela con `printf 'ATEMPO_POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 32)" >> .env`; ese formato es seguro en la URL de `DATABASE_URL`. CI crea una contraseña efímera. Estas credenciales son solo para desarrollo local.

Para un arranque manual con la administración, añade al `.env` local `ATEMPO_ADMIN_STATE_TOKEN` con la misma credencial que usa el router. `pnpm run atempo` configura ambas partes automáticamente.

Al reutilizar un volumen PostgreSQL 17 creado antes de añadir el esquema operativo, comprueba primero las tablas de la base configurada:

```powershell
docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\dt"'
```

`postgres/init/01_schema.sql` se ejecuta automáticamente solo al crear un volumen vacío; montarlo después no aplica el esquema. Si no hay tablas de aplicación ni datos que preservar, haz antes una copia de seguridad y aplica el esquema una sola vez, dentro de una transacción:

```powershell
Get-Content -Raw -Encoding UTF8 postgres/init/01_schema.sql | docker compose exec -T postgres sh -c 'psql --single-transaction -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

Si ya hay tablas o datos, no vuelvas a aplicar el script ni borres el volumen: requiere una migración explícita.

Las pruebas y comprobaciones se ejecutan con las dependencias Linux del volumen Docker:

```sh
docker compose run --rm api-postgresql pnpm typecheck
docker compose run --rm api-postgresql pnpm lint
docker compose run --rm api-postgresql pnpm test
docker compose run --rm api-postgresql pnpm build
```

`pnpm test:db` prueba las rutas contra PostgreSQL. Usa la base desechable `postgres-test-db` y vacía sus tablas; nunca usa `DATABASE_URL`:

```sh
docker compose --profile test up -d --wait postgres-test-db
docker compose run --rm api-postgresql pnpm test:db
docker compose --profile test stop postgres-test-db
```

### Arranque local

Desde `api-postgresql/`:

```sh
pnpm install
pnpm dev
```

Por defecto escucha en el puerto `3001`. Puedes cambiarlo con `PORT`.

Define `DATABASE_URL` antes de arrancar. Para la administración, aplica la [migración del directorio](../docs/POSTGRES.md#configuración) y proporciona el mismo `ATEMPO_ADMIN_STATE_TOKEN` al router y a esta API.

```sh
# PowerShell
$env:DATABASE_URL = "postgres://usuario:clave@localhost:5432/atempo"
pnpm dev
```

## Probar con Swagger

Con la base en marcha (`docker compose up api-postgresql`), abre `http://localhost:3001/docs`.

1. **health** → `GET /health` → **Execute**: **200**; **503** si la base no responde.
2. **person** → `GET /person`: **200** con las filas de `person`.
   - `GET /person/{id}`: con el `id` de una fila → **200**; otro UUID válido → **404**; un `id` que no es UUID → **400**; base caída → **503**.
   - `POST /person` con `identification_document`, `email`, `first_name` y `last_name` (y, si quieres, `birth_date` y `phone`): **201**; email o documento ya usados → **409**; un obligatorio ausente o vacío, o un `birth_date` que no es `AAAA-MM-DD` → **400**; base caída → **503**.
   - `PATCH /person/{id}` con los campos que cambian: **200**; cuerpo sin cambios → **400**; UUID que no existe → **404**; email o documento de otra persona → **409**.
   - `DELETE /person/{id}`: **204**; si la persona no existe → **404**; si es `organization_admin`, o `teacher` en un curso → **409**; un `id` que no es UUID → **400**.
3. **course** → `GET /course`: **200** con las filas de `course`. El resto de rutas de curso sigue las reglas de [Cursos](#cursos).
4. **organization** → `GET /organization`: **200** con las filas de `organization` (`id`, `name` y `tax_id`). Con la tabla vacía devuelve `[]`; si la consulta falla, **503**.
   - `GET /organization/{id}`: con el `id` de una fila → **200**; otro UUID válido → **404**; un `id` que no es UUID → **400**; base caída → **503**.
   - `POST /organization` con `name`, `tax_id` y `admin` (`identification_document`, `email`, `first_name`, `last_name` y, si quieres, `birth_date` y `phone`): **201** con `organization` y `admin`; `tax_id`, documento o email ya usados → **409**; un obligatorio ausente o vacío, `admin` ausente o un `birth_date` que no es `AAAA-MM-DD` → **400**; base caída → **503**.
   - `PATCH /organization/{id}` con `name` o `tax_id`: **200**; cuerpo sin cambios → **400**; UUID que no existe → **404**; `tax_id` de otra organización → **409**; un `id` que no es UUID → **400**; base caída → **503**.
   - `DELETE /organization/{id}`: **204**; si no existe → **404**; un `id` que no es UUID → **400**; base caída → **503**. Borra sus cursos y matrículas, no las personas.
5. **person-role** → `GET /person-role`: **200** con las filas de `person_role`.
   - `POST /person-role` con `{ "person_id", "role" }` (`role`: `organization_admin`, `teacher` o `student`): persona existente y rol nuevo → **201** con `person_id` y `role`; `organization_admin`, un rol que la persona ya tiene o `student` mezclado con otro rol → **409**; persona inexistente con `teacher` o `student` → **404**; UUID mal formado, rol fuera de los tres valores o cuerpo incompleto → **400**; si la base no responde → **503**. Los campos de más del cuerpo se descartan.
6. **person-course** → `GET /person-course`: **200** con las filas de `person_course` (`person_id` y `course_id`). Con la tabla vacía devuelve `[]`; si la consulta falla, **503**.
   - `POST /person-course` con `{ "person_id", "course_id" }`: persona y curso existentes y pareja nueva → **201**; la misma pareja otra vez, o una persona que no es `student` ni `teacher` → **409**; un id que no está en `person` o `course` → **404**; UUID mal formado o cuerpo vacío → **400**; si la base no responde → **503**. El POST no crea persona ni curso.
   - `DELETE /person-course/{personId}/{courseId}`: si existe la matrícula → **204** y deja de salir en `GET /person-course`; si no existe → **404**; un parámetro que no es UUID → **400**; si la base no responde → **503**. `person` y `course` no se borran.

El documento OpenAPI en JSON está en `/docs-json`.

Otros comandos, desde `api-postgresql/`:

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

- `pnpm exec depcruise --config .dependency-cruiser.cjs src` — comprueba las fronteras entre capas descritas en `docs/ARCHITECTURE.md`.
- `pnpm test` — e2e de todas las rutas, de los errores y de Swagger, sustituyendo los contratos de cada módulo; no requiere PostgreSQL. El comportamiento contra la base lo prueba `pnpm test:db`.
