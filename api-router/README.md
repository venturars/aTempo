# api-router

Servicio REST con NestJS y TypeScript. Recibe las peticiones de los frontends (Electron y web) y las adapta. Auth0 (`register`, `login`, `refresh`, `logout`, `me`) vive en `src/auth/`. `AuthService` orquesta los casos de uso y habla con Auth0 a través del puerto `IdentityProvider`. Lo implementan las piezas `auth0-*`: el cliente de Auth0, la configuración, la verificación del access token y la caché de las claves de firma, que guarda el JWKS 5 minutos. La capa de cada pieza está en el [mapa de capas](../docs/ARCHITECTURE.md#mapa-de-capas). Tras login, register o `me` correctos, el router llama a `afterAuth({ email })` de [`sdk/`](../sdk/) (`atempo-sdk`, `file:../sdk`). El router traduce HTTP y delega las reglas de negocio en la SDK: las de la sesión web (el perfil web y la normalización del correo) y las del mock de la pestaña Hoy en `src/mock-api/` (abrir y cerrar sesiones, código del QR, correcciones y llegadas), descritas más abajo.

Admin HTTP (mock en memoria, `Authorization: Bearer` no vacío o cookie web `atempo_access` no vacía; con la cookie, `Origin` tiene que ser `ATEMPO_WEB_ORIGIN`, y solo un `GET` puede llegar sin `Origin`; si no, `403` `WEB_ORIGIN_NOT_ALLOWED`): módulos Nest `organization/`, `person/` y `course/` (controller → service → `atempo-sdk`). `POST /organizations`; `GET` y `PATCH /organizations/:organizationId`; `POST` y `GET /organizations/:organizationId/people`; `GET`, `PATCH` y `DELETE /people/:personId`; `POST` y `GET /organizations/:organizationId/courses`; `GET`, `PATCH` y `DELETE /organizations/:organizationId/courses/:courseId`; `GET …/courses/:courseId/students` (solo rol `student`; distinto de `GET /courses/:courseId/students` del mock de Hoy); `POST` y `GET /organizations/:organizationId/courses/:courseId/people`; `DELETE .../people/:personId` (204). Mismo cuerpo de error que el contrato v1.

Expone `GET /health`, `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout` y `GET /auth/me`. Electron y web usan los mismos paths. Electron intercambia tokens en JSON; la web, con origen `ATEMPO_WEB_ORIGIN`, guarda access y refresh en cookies HttpOnly. `POST /auth/register` desde la web es el alta de una organización: fija las cookies del alta y devuelve `profile: admin` y `person: null` en la respuesta de registro. `POST /organizations` crea la organización y su persona administradora. `GET /auth/me` con Bearer devuelve `{ "email", "person" }`; con cookie de access, `{ "email", "profile", "person" }`, con el perfil derivado del JWT verificado (no de `atempo_identity`) que decide `findWebProfile` de la SDK: el de la demo para sus dos correos y, fuera de ella, `admin` si la persona es `organization_admin`. `person` es la persona de la SDK con ese correo, con la forma de `GET /people/:personId`, o `null`. `afterAuth` usa el claim `email`; si no hay persona, el resultado es ok y no crea. `CONFIGURATION` o `PERSISTENCE` → 503 `POSTGRES_API_UNAVAILABLE`. `VALIDATION` → 400, no 503. Logout no llama a la SDK, y `afterAuth` solo se llama después de un login o una verificación del token correctos; refresh solo la llama con una cuenta fuera de la demo, para saber su perfil. Una petición puede acabar en error de Auth0 con la SDK ya llamada: el login web llama a `afterAuth` y después comprueba el token, y si en ese paso Auth0 no entrega sus claves de firma, responde 503 `AUTH_PROVIDER_UNAVAILABLE`.

## Registro de fallos

Cada 503 `POSTGRES_API_UNAVAILABLE` deja una línea de error con el código del `AppError` (`CONFIGURATION` o `PERSISTENCE`), el servicio `api-postgresql` y la causa, con el formato común más un texto fijo propio: `tiempo agotado`, cuando la causa es el tiempo agotado de una petición. Un 500 `INTERNAL_ERROR` deja el tipo de la excepción y la causa con ese mismo formato, más las líneas de la traza sin el mensaje; si lo lanzado no es un `Error`, solo `sin código`. El registro no lleva el objeto del error, mensajes libres, datos de conexión ni datos de la petición. La tabla de causas y los puntos que escriben la línea están en [«Registro de fallos»](../docs/ARCHITECTURE.md#registro-de-fallos).

## Mock del contrato API v1

Con `API_MOCK=true`, el router sirve los ocho endpoints del contrato API v1 que usa la pestaña Hoy del panel del profesor:

- `GET /sessions?date=YYYY-MM-DD`
- `GET /sessions/:sessionId`
- `GET /sessions/:sessionId/attendances`
- `POST /sessions/:sessionId/open`
- `POST /sessions/:sessionId/close`
- `GET /sessions/:sessionId/check-in-code`
- `PUT /sessions/:sessionId/attendances/:studentId`
- `GET /courses/:courseId/students`

Está en `src/mock-api/`. Las reglas las decide la SDK, con las funciones que expone `createSdk()`: abrir solo una sesión programada y del día, cerrar solo una abierta y pasar sus pendientes a ausentes, generar y validar el código del QR, registrar la llegada y corregir la asistencia. `MockApiService` delega las lecturas y escrituras en `createSdk().teacherSessions`. La SDK guarda cada sesión con su hora de apertura, sus fichajes y sus correcciones en `api-sqlite`. El router conserva la validación, HTTP y autenticación, y usa `src/mock-api/map-attendance-error.ts` para traducir los errores de la SDK. Si la persistencia no está disponible, responde `503 SERVICE_UNAVAILABLE`.

El motivo de una corrección es opcional: sin él, o vacío, el registro guarda `reason: null`. En una corrección a `present` o `late`, no enviar `checkedInAt` conserva la hora del registro y enviar `checkedInAt: null` la deja vacía. Una corrección a `absent` no admite `checkedInAt`, ni siquiera `null`: responde `400 VALIDATION_FAILED`.

Hay una clase de AI Engineering cada día (09:00–18:00, `+01:00`, margen de 10 minutos) con 16 alumnos: los 15 de la clase y Ada López (`ada.lopez@clase.test`), la alumna de demo de la web. Reiniciar el router conserva el estado en el volumen de SQLite. Los ocho endpoints de la lista pasan por `BearerGuard` (`src/shared/bearer.guard.ts`), el único guard de Bearer del router y el mismo de la administración. El guard comprueba que llegue `Authorization: Bearer` con un token no vacío o la cookie `atempo_access` enviada desde `ATEMPO_WEB_ORIGIN` (un `GET` sin `Origin` también vale); sin ninguno de los dos responde `401 UNAUTHENTICATED`, y con la cookie desde otro origen, `403 WEB_ORIGIN_NOT_ALLOWED`. No valida el token contra Auth0.

`POST /check-ins` y `GET /students/me/attendances` verifican el token de Auth0 y usan el correo verificado para identificar al alumno en la lista de Hoy. Aceptan `Authorization: Bearer` con prioridad sobre la cookie `atempo_access`. Con cookie, el POST exige el `Origin` configurado en `ATEMPO_WEB_ORIGIN`. El GET acepta ese origen o una petición sin `Origin`. Otro origen declarado con cookie recibe `403 WEB_ORIGIN_NOT_ALLOWED`. Una sesión ausente o inválida recibe `401`.

`POST /check-ins` registra la llegada con `{ "code" }`, las seis cifras del QR. La SDK genera un código cada 30 segundos y acepta el del periodo actual o el del anterior. Devuelve `201` con la llegada nueva, presente hasta el inicio más `lateMinutes`, ese instante incluido, y tarde después. Si ya hay marca, devuelve `200`. Devuelve `400 CHECK_IN_CODE_EXPIRED` si caducó el código, `400 CHECK_IN_CODE_INVALID` sin lista abierta o con otro código y `404 STUDENT_NOT_ENROLLED` si el correo no está en la clase.

Con cookie, `POST /check-ins` admite la cabecera opcional `X-Atempo-Expected-Student` con el correo del alumno esperado, normalizado y codificado con `encodeURIComponent`. Antes de registrar la llegada, el router compara la cabecera con el correo verificado de la sesión, normalizado y codificado del mismo modo. Si difieren, responde `409 WEB_SESSION_CHANGED`. Si coinciden, el router añade dos cabeceras a la respuesta `200` o `201`. `X-Atempo-CheckIn-Session` contiene el identificador de la sesión de clase codificado con `encodeURIComponent`. `X-Atempo-CheckIn-Date` contiene la fecha de inicio programada de esa sesión en formato `YYYY-MM-DD`, igual que el campo `date` del historial. Las peticiones con Bearer y las peticiones con cookie que omiten la cabecera se procesan con el correo verificado. El cuerpo de los `200` y `201` contiene el objeto de la marca con cualquiera de los dos métodos de autenticación.

`GET /students/me/attendances` devuelve la marca vigente del alumno por sesión desde la misma persistencia que usa Hoy. El router elige al alumno por el correo del token verificado, con independencia de los parámetros de consulta. La respuesta lleva `Cache-Control: no-store`. En un `200` autenticado por cookie, el router añade `X-Atempo-Student-Email` con el correo verificado de esa consulta, normalizado y codificado con `encodeURIComponent`. La web usa la cabecera para vincular la respuesta con el perfil activo.

Un `200` devuelve el mismo array con cookie o Bearer. Cada objeto contiene `sessionId` (`string`), `date` (`YYYY-MM-DD` de la clase guardada), `checkedInAt` (`string` o `null`) y `status` (`present`, `late` o `absent`). La web y Electron aceptan un separador `T` o un espacio entre la fecha y la hora en `checkedInAt`. El historial omite las marcas pendientes y ordena por el instante de inicio descendente, con desempate por `sessionId`. Un alumno matriculado sin marcas recibe `200` con `[]`. Un correo sin matrícula recibe `404 STUDENT_NOT_ENROLLED` y un fallo de persistencia recibe `503 SERVICE_UNAVAILABLE`.

Los errores siguen la sección «Errores» del contrato: `statusCode`, `error`, `code`, `message` y, en validación, `details`. Lo hacen `src/contract/` y el `exceptionFactory` del `ValidationPipe`, que valen también para los endpoints reales.

Compose arranca el router con `API_MOCK=true` y solo lo publica en `127.0.0.1`. Las rutas de Hoy, `POST /check-ins` y `GET /students/me/attendances` se montan con `API_MOCK=true`.

## Arranque

Desde `api-router/`:

```sh
pnpm install
pnpm dev
```

Por defecto escucha en el puerto `3000`. Puedes usar la variable `PORT`. Si activas `API_MOCK=true` fuera de Compose, configura `API_SQLITE_URL` con la URL del servicio de persistencia, por ejemplo `http://127.0.0.1:3002`.

Para repetir la prueba de reinicio con SQLite en disco, arranca una instancia desechable de `api-sqlite` y pasa su URL al proceso de Jest en `ATEMPO_TEST_SQLITE_URL`. Ejecuta `pnpm test --runInBand teacher-session-persistence`.

## Auth0

Configura `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET` y `AUTH0_AUDIENCE` en el `.env` local de la raíz antes de iniciar Compose. `AUTH0_DOMAIN` es el dominio HTTPS del tenant y `AUTH0_AUDIENCE` es el API Identifier configurado en Auth0. Compose solo pasa estas variables al servicio `api-router`; el secreto no entra en los frontends ni se versiona. La aplicación Auth0 debe tener Password Grant y acceso a la conexión de usuarios. En la web, las cuentas de la demo `profesor@atempo.test` y `ada.lopez@clase.test` entran con el perfil de demo; fuera de la demo, el login web admite el perfil `admin` de quien es `organization_admin`. Esas reglas y la lista de correos de la demo viven en la SDK (`sdk/src/domain/web-profile.ts`).

`POST /auth/login` recibe `{ "email": "...", "password": "..." }`. Sin origen web responde `{ "accessToken": "...", "expiresIn": 3600, "refreshToken": "..." }` cuando Auth0 incluye duración y refresh. Con origen `ATEMPO_WEB_ORIGIN` (por defecto `http://localhost:5191`) responde `{ "email", "profile", "person" }`, fija cookies HttpOnly `atempo_access`, `atempo_refresh` y `atempo_identity` (`SameSite=Lax`, `Path=/`, `Secure` en HTTPS, sin `Max-Age`) y no incluye tokens en el JSON. Con origen web, solo admite las dos cuentas de la demo y a quien es `organization_admin`; cualquier otra cuenta recibe `401` `INVALID_CREDENTIALS`. Credenciales rechazadas o un origen distinto del configurado cuando se envía `Origin` devuelven `401` o `403`. `POST /auth/register` recibe el mismo cuerpo y responde `201`: sin origen web, con `{ "userId", "token", "refreshToken" }`; con origen web, con `{ "email", "profile", "person" }` y las mismas cookies; un correo duplicado es `409` `USER_EXISTS`. `POST /auth/refresh` con `{ "refreshToken" }` responde `{ "token", "refreshToken" }`; con origen web lee la cookie, llama a Auth0 y reescribe las cookies sin devolver tokens. `POST /auth/logout` con cuerpo revoca el refresh; con origen web revoca el de la cookie y la borra. `GET /auth/me` con `Authorization: Bearer` devuelve `{ "email", "person" }`; con cookie de access valida el JWT y responde `{ "email", "profile", "person" }` según el correo del token. `atempo_identity` es informativa en login y refresh; el servidor no la usa para autorizar. Auth0 debe incluir `email` en el access token; si no, `/auth/me` responde `401` `INVALID_TOKEN`. `/health` y `/docs` son públicos. Las funciones de cookie están en `src/shared/cookies.ts`.

Con una cookie de acceso verificada para una cuenta sin persona ni perfil demo, `GET /auth/me` responde `401 WEB_PROFILE_UNAVAILABLE` y deja intactas las cookies. Esto permite corregir y reenviar el alta mientras el acceso provisional siga vigente. La web vuelve a comprobar el perfil cuando `POST /organizations` crea la persona administradora. Las credenciales caducadas o inválidas siguen el flujo habitual de renovación.

Durante el desarrollo, Vite envía `/api/*` al router y quita el prefijo `/api`. El destino por defecto es `http://localhost:3000`; se configura con `ATEMPO_API_ROUTER_PORT`. El comando `pnpm run atempo --router-only` prepara e inicia el router y SQLite en el proyecto Compose `atempo` con el `.env` de Auth0.

## Docker Compose

Tras `docker compose run --rm setup`, el servicio forma parte del entorno Compose: desde la raíz, `docker compose up api-router` lo sirve en <http://localhost:3000>. El proyecto Compose `atempo` monta `./api-router` y `./sdk` en ese servicio, instala `file:../sdk` y pasa `API_POSTGRESQL_URL=http://api-postgresql:3001` y `API_SQLITE_URL=http://api-sqlite:3002`. Compose inicia `api-sqlite` como dependencia de `api-router`. `pnpm run atempo --router-only` reutiliza ese mismo servicio y puerto; `--port` permite elegir otro puerto cuando haga falta. `docker compose up api-router api-postgresql api-sqlite api-rustfs` inicia las cuatro APIs actuales; PostgreSQL y RustFS arrancan como dependencias de sus servicios. La base y los datos de persistencia permanecen en volúmenes separados.

Las pruebas y comprobaciones se ejecutan con el volumen Linux del paquete: `docker compose run --rm api-router pnpm test` (sustituye `test` por `typecheck`, `lint`, `test:ci` o `build`). El router usa la copia de la SDK instalada en su volumen. Si la SDK ha cambiado, reconstrúyela antes de comprobar el router:

```sh
docker compose run --rm sdk pnpm build
docker compose run --rm api-router pnpm install --frozen-lockfile --force
```

El script `test:ci` ejecuta la misma suite e2e sin servicios externos para que `code-check.yml` la lance en cada pull request.

La comprobación de fronteras se ejecuta con `docker compose run --rm api-router pnpm exec depcruise --config .dependency-cruiser.cjs src`. Las reglas evitan ciclos, acceso a persistencia, dependencias de presentación desde services/shared/contract y cualquier import de `src/mock-api/` salvo desde `src/app.module.ts`. `atempo-sdk` solo se importa como valor en `src/shared/atempo-sdk.module.ts`, `src/contract/map-app-error.ts` y `src/mock-api/sample-data.ts`, que reexporta `codeForPeriod` y `codePeriodOf` para la prueba e2e del mock; en el resto de `src/`, solo como tipo. Fuera de las propias piezas `src/auth/auth0-*`, solo las importa `src/auth/auth.module.ts`, y ellas no importan controllers, services ni DTOs. El mock se conserva hasta que la SDK sirva esos ocho endpoints del contrato v1.

## Probar con Swagger

1. Con el servicio en marcha (`pnpm dev`), abre `http://localhost:3000/docs` (o el mismo puerto que uses con `PORT`).
2. En la sección **health**, abre `GET /health` → **Try it out** → **Execute**.
3. La respuesta debe ser `200` con cuerpo `{ "status": "ok" }`.

El documento OpenAPI en JSON está en `/docs-json`.

Otros comandos, desde `api-router/`:

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm test:ci
pnpm build
```

- `pnpm typecheck` — comprobación de tipos.
- `pnpm lint` — ESLint sobre `src/` y `test/`.
- `pnpm test` — pruebas e2e de `/health`, Swagger, auth (incluidas la caché de claves del JWKS y los 503 de Auth0), organizaciones, cursos, el registro de fallos y el mock del contrato, incluidos sus errores (`test/mock-api-errors.e2e-spec.ts`).
- `pnpm test:ci` — la suite e2e para CI, sin Docker ni servicios externos.
- `pnpm build` — compilación a `dist/`.
