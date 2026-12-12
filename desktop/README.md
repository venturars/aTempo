# desktop

App de escritorio para profesor, alumno y administración, con Electron, React y TypeScript. Las cuentas de ejemplo, la invitación y el QR se prueban como explica el [README raíz](../README.md).

## Login con Auth0

Con `ATEMPO_API_ROUTER_URL=http://localhost:3000` en el entorno del proceso Electron, el login y el registro llaman al router mediante el proceso principal de Electron. El Access Token y el Refresh Token se cifran con `safeStorage` y solo permanecen en memoria del proceso principal hasta salir o cerrar la aplicación. El renderer no recibe los tokens. Para otros hosts, la URL del router debe usar HTTPS; HTTP solo se admite en loopback para desarrollo. En Linux se rechaza el backend `basic_text` de `safeStorage`. Si la variable no está configurada, el login y el registro mantienen las cuentas de ejemplo para la demo y Playwright.

Tras el login, el proceso principal verifica con `GET /auth/me` que el correo autenticado coincide con el correo normalizado del formulario. En modo HTTP, Administración requiere una persona activa con el rol `organization_admin`. Las cuentas Auth0 de ejemplo de profesor y alumno también abren sus paneles. Si la identidad carece de un perfil admitido, Electron cierra la sesión recién abierta y vuelve al login.

Ante `401`, el proceso principal comparte la renovación en curso y repite cada petición una vez con el nuevo token. Si el servicio de renovación falla temporalmente, se conservan la sesión y el formulario de administración para reintentar. Si la renovación se rechaza o el nuevo token vuelve a recibir `401`, se cierra esa sesión. «Cerrar sesión» limpia los tokens locales y vuelve al login aunque falle la revocación en el servidor. Si puede leer el refresh token guardado, el proceso principal solicita su revocación con `POST /auth/logout`.

## Administración HTTP

Con `--api-transport=http`, Personas, Cursos y Mis clases usan el mismo directorio y planificación en PostgreSQL que la web. Las sesiones de asistencia y los fichajes de Hoy usan SQLite. Ante `403`, Electron oculta el directorio y descarta las respuestas anteriores mientras vuelve a comprobar la identidad, el rol y la organización. Si se confirma la pérdida de acceso, la cuenta con perfil docente vuelve a Hoy y la cuenta exclusivamente administrativa vuelve al login.

Un curso admite varios docentes y Mis clases incluye los cursos en los que la persona es docente principal o adicional. Al editar, el formulario envía la versión leída y los campos modificados. Si se pierde la respuesta de una baja, al reintentar se consulta el estado en la API. Una ausencia confirmada retira el curso y sus sesiones, o solo la sesión si esa era la baja. Si la API confirma que el registro existe, se conserva y se puede volver a solicitar la baja.

## Arrancar

Con Node 24 y pnpm 10.33.0:

```bash
$ pnpm install --frozen-lockfile
$ pnpm dev
$ pnpm dev -- --invitation=731905
```

El último comando simula el enlace de invitación de Lucía.

### Visual test

Builds the app and runs Playwright serially through `tests/helpers/electron.ts`. The hidden Electron harness requires macOS and loads the real built main, preload and renderer. The checks and the screenshots are documented in [docs/STYLE.md](../docs/STYLE.md).

Before running the suite, build the app, run the source/build preflight and check the harness with its smoke test:

```bash
$ pnpm exec electron-vite build
$ node tests/helpers/hidden-preflight.cjs
$ pnpm exec playwright test tests/hidden-electron.spec.ts --workers=1
```

The smoke checks DOM input, hash navigation and a nonempty screenshot while the native window stays hidden and unfocused. Guards are installed before the built main loads; a separate watchdog observes the foreground application from before launch through cleanup. If the preflight, observer or smoke fails, stop before running the suite.

Each launch prints `Hidden Electron evidence: <directory>`. That temporary directory contains `native.jsonl`, `foreground.jsonl` and `lifecycle.jsonl` for the window, foreground and process cleanup audit. The smoke screenshot is saved in its Playwright test output directory.

After the smoke passes:

```bash
$ pnpm run test:visual
```

### Build

```bash
# For windows
$ pnpm run build:win

# For macOS
$ pnpm run build:mac

# For Linux
$ pnpm run build:linux
```
