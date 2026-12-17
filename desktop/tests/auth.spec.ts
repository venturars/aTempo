import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import {
  expect,
  test,
  type ConsoleMessage,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { launchHiddenElectron } from './helpers/electron'
import type { AuthPerson } from '../src/preload/auth'

type MockAuthServer = {
  url: string
  close: () => Promise<void>
  setMeUnauthorized: (unauthorized: boolean) => void
  setMeEmail: (email: string) => void
  requests: Array<{ method: string; path: string; authorization?: string; body?: unknown }>
}

const accessToken = 'mock-access-token-that-must-not-reach-the-renderer'
const refreshToken = 'mock-refresh-token-that-must-not-reach-the-renderer'
const logoutErrorBody = 'mock-logout-response-body-that-must-not-be-logged'

const teacherPerson: AuthPerson = {
  id: 'person-teacher',
  organization_id: 'org-auth-test',
  first_name: 'Ventura',
  last_name: 'Rodríguez',
  roles: ['teacher'],
  invitation_status: 'active'
}
const studentPerson: AuthPerson = {
  id: 'person-student',
  organization_id: 'org-auth-test',
  first_name: 'Ada',
  last_name: 'López',
  roles: ['student'],
  invitation_status: 'active'
}

type AuthBridge = {
  auth: {
    isConfigured: () => Promise<boolean>
    login: (credentials: { email: string; password: string }) => Promise<{ email: string }>
    register: (credentials: { email: string; password: string }) => Promise<{ email: string }>
    me: () => Promise<{ email: string } | null>
    logout: () => Promise<void>
  }
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  let body = ''
  for await (const chunk of request) body += chunk.toString()
  return body === '' ? undefined : JSON.parse(body)
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify(body))
}

async function createMockAuthServer(logoutStatus: number | null): Promise<MockAuthServer> {
  const requests: MockAuthServer['requests'] = []
  let unauthorized = false
  let meEmailOverride: string | null = null
  let lastLoginEmail: string | null = null
  const server: Server = createServer(async (request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
    if (!path.startsWith('/auth/')) return sendJson(response, 404, { code: 'NOT_FOUND' })
    const body = await readBody(request)
    requests.push({
      method: request.method ?? '',
      path: request.url ?? '',
      authorization: request.headers.authorization,
      body
    })

    if (request.method === 'POST' && request.url === '/auth/login') {
      if ((body as { password?: string } | undefined)?.password === 'invalid') {
        sendJson(response, 401, { code: 'INVALID_CREDENTIALS' })
        return
      }
      const loginEmail = (body as { email?: string } | undefined)?.email
      if (typeof loginEmail === 'string' && loginEmail.trim() !== '') {
        lastLoginEmail = loginEmail.trim().toLowerCase()
      }
      sendJson(response, 200, { accessToken, refreshToken, expiresIn: 3600 })
      return
    }

    if (request.method === 'POST' && request.url === '/auth/register') {
      if ((body as { email?: string } | undefined)?.email === 'existe@atempo.test') {
        sendJson(response, 409, { code: 'USER_EXISTS' })
        return
      }
      sendJson(response, 201, {
        userId: 'auth0|sample-user',
        token: accessToken,
        refreshToken
      })
      return
    }

    if (request.method === 'POST' && request.url === '/auth/refresh') {
      sendJson(response, 401, { code: 'INVALID_REFRESH_TOKEN' })
      return
    }

    if (request.method === 'POST' && request.url === '/auth/logout') {
      if (logoutStatus === null) response.destroy()
      else if (logoutStatus === 200) sendJson(response, 200, { success: true })
      else sendJson(response, logoutStatus, { detail: logoutErrorBody })
      return
    }

    if (request.method === 'GET' && request.url === '/auth/me') {
      if (unauthorized || request.headers.authorization !== `Bearer ${accessToken}`) {
        sendJson(response, 401, { code: 'UNAUTHORIZED' })
        return
      }
      const email = meEmailOverride ?? lastLoginEmail ?? 'profesor@atempo.test'
      const person =
        email === 'profesor@atempo.test'
          ? teacherPerson
          : email === 'ada.lopez@clase.test'
            ? studentPerson
            : null
      sendJson(response, 200, { email, person })
      return
    }

    sendJson(response, 404, { code: 'NOT_FOUND' })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Mock server did not bind')

  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    setMeUnauthorized: (value) => {
      unauthorized = value
    },
    setMeEmail: (email) => {
      meEmailOverride = email
    },
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
  }
}

async function withRouter<T>(
  run: (router: MockAuthServer) => Promise<T>,
  logoutStatus: number | null = 200
): Promise<T> {
  const router = await createMockAuthServer(logoutStatus)
  const originalUrl = process.env.ATEMPO_API_ROUTER_URL
  process.env.ATEMPO_API_ROUTER_URL = router.url
  try {
    return await run(router)
  } finally {
    if (originalUrl === undefined) delete process.env.ATEMPO_API_ROUTER_URL
    else process.env.ATEMPO_API_ROUTER_URL = originalUrl
    await router.close()
  }
}

async function withElectron<T>(
  run: (app: ElectronApplication, page: Page) => Promise<T>,
  flags: string[] = []
): Promise<T> {
  const app = await launchHiddenElectron(flags)
  try {
    const page = await app.firstWindow()
    return await run(app, page)
  } finally {
    await app.close()
  }
}

test.describe('Auth0 desktop session bridge', () => {
  test.skip(
    process.platform !== 'darwin',
    'The hidden Electron harness is available on macOS only.'
  )

  test('authenticates the demo teacher, sends a Bearer token, and keeps the token out of the renderer', async () => {
    await withRouter(async (router) =>
      withElectron(async (_app, page) => {
        await page.getByLabel('Correo', { exact: true }).fill('profesor@atempo.test')
        await page.getByLabel('Contraseña', { exact: true }).fill('auth0-test-password')
        await page.getByRole('button', { name: 'Entrar', exact: true }).click()

        await expect(page).toHaveURL(/#\/teacher\/panel$/)
        await expect(page.getByRole('heading', { level: 1, name: 'Hoy' })).toBeVisible()
        expect(router.requests.map(({ path }) => path)).toEqual(['/auth/login', '/auth/me'])
        expect(router.requests[0]).toMatchObject({
          method: 'POST',
          body: { email: 'profesor@atempo.test', password: 'auth0-test-password' }
        })
        expect(router.requests[1]?.authorization).toBe(`Bearer ${accessToken}`)

        const bridge = await page.evaluate(async () => {
          const user = await (window as unknown as { api: AuthBridge }).api.auth.me()
          return { user, methods: Object.keys((window as unknown as { api: AuthBridge }).api.auth) }
        })
        expect(bridge.user).toEqual({ email: 'profesor@atempo.test', person: teacherPerson })
        expect(bridge.methods).toEqual(['isConfigured', 'login', 'register', 'me', 'logout'])
        expect(JSON.stringify(bridge)).not.toContain(accessToken)
        expect(JSON.stringify(bridge)).not.toContain(refreshToken)
      })
    )
  })

  test('routes the Auth0 demo student to the student dashboard', async () => {
    await withRouter(async (router) =>
      withElectron(async (_app, page) => {
        await page.getByLabel('Correo', { exact: true }).fill('ada.lopez@clase.test')
        await page.getByLabel('Contraseña', { exact: true }).fill('auth0-test-password')
        await page.getByRole('button', { name: 'Entrar', exact: true }).click()

        await expect(page).toHaveURL(/#\/student\/dashboard$/)
        expect(router.requests.map(({ path }) => path)).toEqual(['/auth/login', '/auth/me'])
        expect(router.requests[1]?.authorization).toBe(`Bearer ${accessToken}`)
      })
    )
  })

  test('rejects login when the form email does not match the JWT email claim', async () => {
    await withRouter(async (router) =>
      withElectron(async (_app, page) => {
        router.setMeEmail('otro@atempo.test')
        await page.getByLabel('Correo', { exact: true }).fill('profesor@atempo.test')
        await page.getByLabel('Contraseña', { exact: true }).fill('auth0-test-password')
        await page.getByRole('button', { name: 'Entrar', exact: true }).click()

        const alert = page.getByRole('alert')
        await expect(alert).toBeVisible()
        await expect(page.getByRole('heading', { level: 1, name: 'Hoy' })).toHaveCount(0)
        expect(router.requests.map(({ path }) => path)).toEqual(['/auth/login', '/auth/me'])
        await expect(
          page.evaluate(() => (window as unknown as { api: AuthBridge }).api.auth.me())
        ).resolves.toBeNull()
      })
    )
  })

  test('rejects invalid credentials without creating an authenticated session', async () => {
    await withRouter(async (router) =>
      withElectron(async (_app, page) => {
        await page.getByLabel('Correo', { exact: true }).fill('profesor@atempo.test')
        await page.getByLabel('Contraseña', { exact: true }).fill('invalid')
        await page.getByRole('button', { name: 'Entrar', exact: true }).click()
        const alert = page.getByRole('alert')
        await expect(alert).toBeVisible()
        await expect(alert).not.toContainText('cuenta de ejemplo')
        await expect(page.getByRole('heading', { level: 1, name: 'Hoy' })).toHaveCount(0)
        expect(router.requests.map(({ path }) => path)).toEqual(['/auth/login'])
      })
    )
  })

  test('registers through the router and keeps tokens out of the renderer', async () => {
    await withRouter(async (router) =>
      withElectron(
        async (_app, page) => {
          // #130 removed the sign-up screen and its flag: the app opens the login.
          await expect(page.getByLabel('Correo', { exact: true })).toBeVisible()
          await expect(page.getByLabel('Nombre completo')).toHaveCount(0)
          await expect(page.getByRole('button', { name: 'Crear mi cuenta' })).toHaveCount(0)
          expect(router.requests).toEqual([])
        },
        ['--sign-up']
      )
    )
  })

  test('clears the token on logout and when /auth/me returns 401', async () => {
    await withRouter(async (router) =>
      withElectron(async (_app, page) => {
        const login = await page.evaluate(() =>
          (window as unknown as { api: AuthBridge }).api.auth.login({
            email: 'ada.lopez@clase.test',
            password: 'auth0-test-password'
          })
        )
        expect(login).toEqual({ email: 'ada.lopez@clase.test', person: studentPerson })

        router.setMeUnauthorized(true)
        await expect(
          page.evaluate(() => (window as unknown as { api: AuthBridge }).api.auth.me())
        ).resolves.toBeNull()
        const requestsAfterUnauthorized = router.requests.length
        await expect(
          page.evaluate(() => (window as unknown as { api: AuthBridge }).api.auth.me())
        ).resolves.toBeNull()
        expect(router.requests).toHaveLength(requestsAfterUnauthorized)

        await page.evaluate(() => (window as unknown as { api: AuthBridge }).api.auth.logout())
        await expect(
          page.evaluate(() => (window as unknown as { api: AuthBridge }).api.auth.me())
        ).resolves.toBeNull()
      })
    )
  })

  test('closes the visible session and returns to login', async () => {
    await withRouter(async (router) =>
      withElectron(async (_app, page) => {
        await page.getByLabel('Correo', { exact: true }).fill('profesor@atempo.test')
        await page.getByLabel('Contraseña', { exact: true }).fill('auth0-test-password')
        await page.getByRole('button', { name: 'Entrar', exact: true }).click()
        await expect(page).toHaveURL(/#\/teacher\/panel$/)

        await page.locator('aside details.dropdown > summary').click()
        await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()

        await expect(page).toHaveURL(/#\/$/)
        await expect(page.getByLabel('Correo', { exact: true })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Cerrar sesión', exact: true })).toHaveCount(
          0
        )
        expect(router.requests.some((request) => request.path === '/auth/logout')).toBe(true)
        const requestCount = router.requests.length
        await expect(
          page.evaluate(() => (window as unknown as { api: AuthBridge }).api.auth.me())
        ).resolves.toBeNull()
        expect(router.requests).toHaveLength(requestCount)
      })
    )
  })

  test('keeps the refresh-token decryption error out of both consoles when signing out', async () => {
    await withRouter(async (router) =>
      withElectron(async (app, page) => {
        await page.getByLabel('Correo', { exact: true }).fill('profesor@atempo.test')
        await page.getByLabel('Contraseña', { exact: true }).fill('auth0-test-password')
        await page.getByRole('button', { name: 'Entrar', exact: true }).click()
        await expect(page).toHaveURL(/#\/teacher\/panel$/)
        await page.locator('aside details.dropdown > summary').click()

        const decryptionError = 'mock-refresh-token-decryption-error-that-must-not-be-logged'
        const diagnostic = 'AUTH_LOGOUT_BRIDGE_ERROR'
        const restoreDecryption = await app.evaluateHandle(
          ({ safeStorage }, { token, message }) => {
            const decryptString = safeStorage.decryptString
            let failures = 0
            safeStorage.decryptString = (encrypted) => {
              const decrypted = decryptString.call(safeStorage, encrypted)
              if (decrypted === token) {
                failures += 1
                throw new Error(message)
              }
              return decrypted
            }
            return () => {
              safeStorage.decryptString = decryptString
              return failures
            }
          },
          { token: refreshToken, message: decryptionError }
        )

        const mainLogs: string[] = []
        const rendererLogs: ConsoleMessage[] = []
        app.on('console', (message) => mainLogs.push(message.text()))
        page.on('console', (message) => rendererLogs.push(message))

        let decryptionFailures: number
        try {
          await Promise.all([
            page.waitForEvent('console', (message) => message.text().includes(diagnostic)),
            page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
          ])
        } finally {
          decryptionFailures = await restoreDecryption.evaluate((restore) => restore())
          await restoreDecryption.dispose()
        }

        expect(decryptionFailures).toBe(1)
        await expect(page).toHaveURL(/#\/$/)
        await expect(page.getByLabel('Correo', { exact: true })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Cerrar sesión', exact: true })).toHaveCount(
          0
        )
        const user = await page.evaluate(async () => {
          const { auth } = (window as unknown as { api: AuthBridge }).api
          const user = await auth.me()
          await auth.logout()
          return user
        })

        expect(user).toBeNull()
        expect(router.requests.map(({ method, path }) => [method, path])).toEqual([
          ['POST', '/auth/login'],
          ['GET', '/auth/me']
        ])
        expect(mainLogs).toEqual([])
        expect(
          await Promise.all(
            rendererLogs.map(async (message) => ({
              type: message.type(),
              arguments: await Promise.all(message.args().map((argument) => argument.jsonValue()))
            }))
          )
        ).toEqual([{ type: 'error', arguments: [diagnostic] }])
      })
    )
  })

  for (const { outcome, status, diagnostics } of [
    { outcome: 'a successful response', status: 200, diagnostics: [] },
    { outcome: 'an HTTP error', status: 503, diagnostics: [['AUTH_LOGOUT_HTTP_ERROR']] },
    { outcome: 'a connection reset', status: null, diagnostics: [['AUTH_LOGOUT_NETWORK_ERROR']] }
  ]) {
    test(`clears both tokens after ${outcome} and records the expected logout diagnostics`, async () => {
      await withRouter(
        async (router) =>
          withElectron(async (app, page) => {
            await page.evaluate(() =>
              (window as unknown as { api: AuthBridge }).api.auth.login({
                email: 'profesor@atempo.test',
                password: 'auth0-test-password'
              })
            )

            const logs: Array<Promise<unknown[]>> = []
            app.on('console', (message) => {
              logs.push(Promise.all(message.args().map((argument) => argument.jsonValue())))
            })

            const user = await page.evaluate(async () => {
              const { auth } = (window as unknown as { api: AuthBridge }).api
              await auth.logout()
              const userAfterLogout = await auth.me()
              await auth.logout()
              return userAfterLogout
            })
            // Read the logs after a round trip on the main debugger connection.
            await app.evaluate(() => undefined)

            expect(user).toBeNull()
            expect(router.requests.map(({ path }) => path)).toEqual([
              '/auth/login',
              '/auth/me',
              '/auth/logout'
            ])
            expect(router.requests[2]?.body).toEqual({ refreshToken })
            expect(await Promise.all(logs)).toEqual(diagnostics)
          }),
        status
      )
    })
  }

  test('starts without an authenticated session after restarting Electron', async () => {
    await withRouter(async () => {
      await withElectron(async (_app, page) => {
        await page.evaluate(() =>
          (window as unknown as { api: AuthBridge }).api.auth.login({
            email: 'profesor@atempo.test',
            password: 'auth0-test-password'
          })
        )
      })

      await withElectron(async (_app, page) => {
        await expect(
          page.evaluate(() => (window as unknown as { api: AuthBridge }).api.auth.me())
        ).resolves.toBeNull()
      })
    })
  })
})
