# desktop

App de escritorio del profesor, con Electron, React y TypeScript. Las cuentas de ejemplo, la invitación y el QR se prueban como explica el [README raíz](../README.md).

## Login con Auth0

Con `ATEMPO_API_ROUTER_URL=http://localhost:3000` en el entorno del proceso Electron, el login y el registro llaman al router mediante el proceso principal de Electron. El Access Token y el Refresh Token se cifran con `safeStorage` y solo permanecen en memoria del proceso principal hasta salir o cerrar la aplicación. El renderer no recibe los tokens. Para otros hosts, la URL del router debe usar HTTPS; HTTP solo se admite en loopback para desarrollo. En Linux se rechaza el backend `basic_text` de `safeStorage`. Si la variable no está configurada, el login y el registro mantienen las cuentas de ejemplo para la demo y Playwright.

El proceso principal envía `Authorization: Bearer <accessToken>` a `GET /auth/me`. Ante un `401`, intenta `POST /auth/refresh` y reintenta `/auth/me` una vez. **Cerrar sesión** llama a `POST /auth/logout`, limpia los tokens y vuelve al login. Las cuentas de prueba con los correos `profesor@atempo.test` y `ada.lopez@clase.test` abren sus paneles de demo. Sus contraseñas reales se configuran en Auth0. El panel web usa su propia sesión con cookies HttpOnly.

Con `--api-transport=http`, una persona activa con el rol `organization_admin` en `GET /auth/me` puede gestionar las personas, los cursos, las matrículas y las sesiones programadas de su organización. `profesor@atempo.test` abre **Hoy** al entrar o restaurar la sesión. Si también tiene permiso de administrador, el menú de cuenta ofrece **Administración** y la cabecera de Administración ofrece **Volver a Hoy**. Ambas vistas usan la misma sesión. El [recorrido de prueba](../README.md#probar-la-administración-de-electron-por-http) explica cómo comprobar los datos al reabrir Electron.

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
