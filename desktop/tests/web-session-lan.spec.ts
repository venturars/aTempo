import { expect, test, type Locator, type Page } from '@playwright/test'
import { FakeAdminServer, routeAdminApi } from './adminApiFake'
import {
  lanAddress,
  lanAdminEmail,
  lanRegisteredEmail,
  lanStudentEmail,
  startLanCookieServer
} from './lanCookieServer'

const adminEntry = (page: Page): Locator =>
  page.getByRole('heading', { level: 1, name: 'Administración', exact: true })
const adminNavigation = (page: Page): Locator =>
  page.getByRole('navigation', { name: 'Administración', exact: true })

test.use({
  launchOptions: {
    args: [`--host-resolver-rules=MAP ${lanAddress} 127.0.0.1`, '--no-proxy-server']
  }
})

test.describe('session cookies on HTTP LAN without Web Locks', () => {
  for (const status of [400, 409] as const) {
    test(`organization sign-up shows a retry warning when the connection drops after HTTP ${status} headers`, async ({
      page,
      baseURL
    }) => {
      const server = await startLanCookieServer(baseURL!, null, { holdRegistrationError: status })
      try {
        await page.goto(`${server.origin}/admin`)
        const submit = page.getByRole('button', { name: 'Crear cuenta', exact: true })
        await submit.click()
        await page.getByLabel('Nombre de la organización', { exact: true }).fill('Escuela Nueva')
        await page
          .getByLabel('Documento de identidad (CIF, NIF, NIE o pasaporte)')
          .fill('B12345678')
        await page.getByLabel('Nombre', { exact: true }).fill('Nora')
        await page.getByLabel('Apellidos', { exact: true }).fill('Vidal')
        await page.getByLabel('Correo', { exact: true }).fill(lanRegisteredEmail)
        await page.getByLabel('Contraseña', { exact: true }).fill('texto-visible')

        const received = page.waitForResponse('**/api/auth/register')
        await submit.click()
        const registration = await received
        expect(registration.status()).toBe(status)
        expect(await registration.request().headerValue('idempotency-key')).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
        )
        const response = await server.authenticationRequested
        expect(response.writableEnded).toBe(false)
        response.destroy()

        await expect(page.getByRole('alert')).toHaveText(
          'Hay un problema temporal de conexión o de servicio. Vuelve a intentarlo más tarde.'
        )
        await expect(submit).toBeEnabled()
      } finally {
        await server.close()
      }
    })
  }

  test('a failed cookie lock shows a recoverable session warning and retries without losing the account', async ({
    page,
    context,
    baseURL
  }) => {
    const api = new FakeAdminServer()
    await routeAdminApi(context, api)
    const server = await startLanCookieServer(baseURL!, api.sessionPerson(lanAdminEmail))
    try {
      await context.addCookies([
        {
          url: server.origin,
          name: 'atempo_access',
          value: 'expired-admin-access',
          httpOnly: true
        },
        { url: server.origin, name: 'atempo_refresh', value: 'admin-refresh', httpOnly: true }
      ])
      await page.addInitScript(() => {
        const open = IDBFactory.prototype.open
        IDBFactory.prototype.open = () => {
          throw new DOMException('IndexedDB temporarily unavailable', 'SecurityError')
        }
        window.addEventListener('restore-indexed-db', () => {
          IDBFactory.prototype.open = open
        })
      })
      await page.goto(`${server.origin}/admin/courses`)
      const warning = page.getByRole('alert').filter({ hasText: 'No se pudo comprobar la sesión.' })
      await expect(warning).toBeVisible()
      expect(server.refreshRequests).toBe(0)
      expect(server.writes).toEqual([])

      await page.evaluate(() => window.dispatchEvent(new Event('restore-indexed-db')))
      await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
      const refresh = await server.refreshRequested
      server.startRefreshResponse(refresh)
      refresh.end('}')
      await expect(page.getByRole('link', { name: 'AI Engineering', exact: true })).toBeVisible()
      await expect(warning).toHaveCount(0)
      expect(server.refreshRequests).toBe(1)
      expect(server.writes).toEqual([])
    } finally {
      await server.close()
    }
  })

  test('logout updates both tabs on HTTP 200 while the body is still pending', async ({
    page,
    context,
    baseURL
  }) => {
    const api = new FakeAdminServer()
    await routeAdminApi(context, api)
    const server = await startLanCookieServer(baseURL!, api.sessionPerson(lanAdminEmail), {
      holdLogoutBody: true
    })
    try {
      await context.addCookies([
        { url: server.origin, name: 'atempo_access', value: 'admin-access', httpOnly: true },
        { url: server.origin, name: 'atempo_refresh', value: 'admin-refresh', httpOnly: true }
      ])
      const otherTab = await context.newPage()
      await otherTab.addInitScript(() => {
        window.addEventListener('focus', (event) => event.stopImmediatePropagation(), true)
      })
      const tabs = [page, otherTab]
      for (const tab of tabs) {
        await tab.goto(`${server.origin}/admin/courses`)
        await expect(tab.getByRole('link', { name: 'AI Engineering', exact: true })).toBeVisible()
        expect(await tab.evaluate(() => [isSecureContext, typeof navigator.locks])).toEqual([
          false,
          'undefined'
        ])
      }

      const confirmed = page.waitForResponse('**/api/auth/logout')
      await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
      const held = await server.logoutRequested
      expect((await confirmed).status()).toBe(200)
      await expect.poll(() => context.cookies(server.origin)).toEqual([])
      for (const tab of tabs) {
        await expect(adminEntry(tab)).toBeVisible()
        await expect(adminNavigation(tab)).toHaveCount(0)
        await expect(tab.getByRole('link', { name: 'AI Engineering', exact: true })).toHaveCount(0)
      }
      expect(held.writableEnded).toBe(false)
      await expect.poll(() => held.destroyed).toBe(true)
      expect(server.writes).toEqual([{ operation: 'logout', access: 'admin-access' }])
    } finally {
      await server.close()
    }
  })

  for (const scenario of ['login', 'register', 'rejected login'] as const) {
    test(`${scenario} reconciles the other HTTP LAN tab according to the response headers`, async ({
      page,
      context,
      baseURL
    }) => {
      const api = new FakeAdminServer()
      await routeAdminApi(context, api)
      const operation = scenario === 'register' ? 'register' : 'login'
      const rejected = scenario === 'rejected login'
      const server = await startLanCookieServer(baseURL!, api.sessionPerson(lanAdminEmail), {
        holdAuthenticationBody: operation,
        rejectLogin: rejected,
        registeredSessionPerson: () => api.sessionPerson(lanRegisteredEmail)
      })
      const saveOrganization = Promise.withResolvers<void>()
      try {
        const changingTab = await context.newPage()
        await changingTab.goto(`${server.origin}${operation === 'register' ? '/admin' : '/'}`)
        if (operation === 'register') {
          await changingTab.getByRole('button', { name: 'Crear cuenta', exact: true }).click()
          await changingTab
            .getByLabel('Nombre de la organización', { exact: true })
            .fill('Escuela Nueva')
          await changingTab
            .getByLabel('Documento de identidad (CIF, NIF, NIE o pasaporte)')
            .fill('B12345678')
          await changingTab.getByLabel('Nombre', { exact: true }).fill('Nora')
          await changingTab.getByLabel('Apellidos', { exact: true }).fill('Vidal')
          await changingTab.getByLabel('Correo', { exact: true }).fill(lanRegisteredEmail)
          await changingTab.getByLabel('Contraseña', { exact: true }).fill('texto-visible')
          await changingTab.route('**/api/organizations', async (route) => {
            if (route.request().method() === 'POST') await saveOrganization.promise
            await route.fallback()
          })
        } else {
          await changingTab.getByLabel('Correo', { exact: true }).fill(lanStudentEmail)
          await changingTab.getByLabel('Contraseña', { exact: true }).fill('auth0-password')
        }

        await context.addCookies([
          { url: server.origin, name: 'atempo_access', value: 'admin-access', httpOnly: true },
          { url: server.origin, name: 'atempo_refresh', value: 'admin-refresh', httpOnly: true }
        ])
        await page.addInitScript(() => {
          window.addEventListener('focus', (event) => event.stopImmediatePropagation(), true)
        })
        await page.goto(`${server.origin}/admin/courses`)
        const oldCourse = page.getByRole('link', { name: 'AI Engineering', exact: true })
        await expect(oldCourse).toBeVisible()

        const refreshesBeforeAuthentication = server.refreshRequests
        const confirmation = changingTab.waitForResponse(`**/api/auth/${operation}`)
        const revalidation = rejected ? null : page.waitForResponse('**/api/auth/me')
        await changingTab
          .getByRole('button', {
            name: operation === 'register' ? 'Crear cuenta' : 'Entrar',
            exact: true
          })
          .click()
        const response = await confirmation
        if (rejected) {
          expect(response.status()).toBe(401)
          await expect(changingTab.getByRole('alert')).toContainText(/correo o la contraseña/i)
          await expect(oldCourse).toBeVisible()
          expect(await context.cookies(server.origin)).toContainEqual(
            expect.objectContaining({ name: 'atempo_access', value: 'admin-access' })
          )
        } else {
          expect(response.status()).toBe(operation === 'register' ? 201 : 200)
          const held = await server.authenticationRequested
          const identity = await revalidation!
          await expect(oldCourse).toHaveCount(0)
          expect(held.writableEnded).toBe(false)
          if (operation === 'register') {
            expect(identity.status()).toBe(401)
            await expect(adminEntry(page)).toBeVisible()
            expect(server.refreshRequests).toBe(refreshesBeforeAuthentication)
            expect(await context.cookies(server.origin)).toContainEqual(
              expect.objectContaining({ name: 'atempo_access', value: 'registered-access' })
            )
            const organization = changingTab.waitForResponse(
              (response) =>
                response.url().endsWith('/api/organizations') &&
                response.request().method() === 'POST'
            )
            saveOrganization.resolve()
            expect((await organization).ok()).toBe(true)
            await expect(page.getByText('Escuela Nueva', { exact: true })).toBeVisible()
          } else {
            expect(identity.status()).toBe(200)
            expect(await identity.json()).toMatchObject({
              email: lanStudentEmail,
              profile: 'student'
            })
            await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada')
            held.destroy()
            await expect(changingTab.getByRole('heading', { level: 1 })).toContainText('Ada')
          }
        }
        expect(server.writes).toEqual([{ operation, access: 'admin-access' }])
      } finally {
        saveOrganization.resolve()
        await server.close()
      }
    })
  }

  for (const scenario of [
    'successful refresh',
    '401 that clears cookies',
    'logout',
    'closed tab'
  ] as const) {
    test(`a later cookie change wins over a ${scenario} on HTTP LAN`, async ({
      page,
      context,
      baseURL
    }) => {
      const api = new FakeAdminServer()
      await routeAdminApi(context, api)
      const server = await startLanCookieServer(baseURL!, api.sessionPerson(lanAdminEmail))
      const changingTab = await context.newPage()
      await changingTab.addInitScript(() => {
        window.addEventListener('focus', (event) => event.stopImmediatePropagation(), true)
      })
      const logout = scenario === 'logout'
      const loginField = changingTab.getByLabel('Correo', { exact: true })
      const oldCourse = page.getByRole('link', { name: 'AI Engineering', exact: true })
      const accessCookie = async (): Promise<string | undefined> =>
        (await context.cookies(server.origin)).find(({ name }) => name === 'atempo_access')?.value
      async function seedAccess(value: string): Promise<void> {
        await context.addCookies([
          { url: server.origin, name: 'atempo_access', value, httpOnly: true, sameSite: 'Lax' },
          {
            url: server.origin,
            name: 'atempo_refresh',
            value: 'admin-refresh',
            httpOnly: true,
            sameSite: 'Lax'
          }
        ])
      }

      try {
        if (logout) await seedAccess('admin-access')
        await changingTab.goto(`${server.origin}${logout ? '/admin' : '/'}`)
        if (logout) await expect(adminNavigation(changingTab)).toBeVisible()
        else await expect(loginField).toBeVisible()
        await seedAccess('admin-access')
        await page.goto(`${server.origin}/admin/courses`)
        await expect(oldCourse).toBeVisible()
        for (const tab of [page, changingTab]) {
          expect(await tab.evaluate(() => [isSecureContext, typeof navigator.locks])).toEqual([
            false,
            'undefined'
          ])
        }

        await seedAccess('expired-admin-access')
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        const refresh = await server.refreshRequested
        await changingTab.evaluate(() => {
          // Observa la petición de la transacción real, sin sustituir el bloqueo de IndexedDB.
          const transaction = IDBDatabase.prototype.transaction
          IDBDatabase.prototype.transaction = function (...args) {
            if (args[1] === 'readwrite') document.documentElement.dataset.cookieWriteQueued = 'true'
            return transaction.apply(this, args)
          }
        })
        if (logout) {
          await changingTab.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
        } else {
          await loginField.fill(lanStudentEmail)
          await changingTab.getByLabel('Contraseña', { exact: true }).fill('auth0-password')
          await changingTab.getByRole('button', { name: 'Entrar', exact: true }).click()
        }
        await expect(changingTab.locator('html')).toHaveAttribute(
          'data-cookie-write-queued',
          'true'
        )
        expect(server.writes).toEqual([])

        if (scenario === 'closed tab') {
          await page.close()
          await server.refreshClosed
        } else if (scenario === '401 that clears cookies') {
          server.rejectRefresh(refresh)
        } else {
          server.startRefreshResponse(refresh)
          await expect.poll(accessCookie).toBe('renewed-admin')
          expect(server.writes).toEqual([])
          refresh.end('}')
        }

        if (logout) {
          await expect(adminEntry(changingTab)).toBeVisible()
          await expect(adminEntry(page)).toBeVisible()
          await expect(oldCourse).toHaveCount(0)
          expect(server.writes).toEqual([{ operation: 'logout', access: 'renewed-admin' }])
          await expect.poll(accessCookie).toBeUndefined()
        } else {
          await expect(changingTab.getByRole('heading', { level: 1 })).toContainText('Ada')
          if (scenario === 'closed tab') {
            server.startRefreshResponse(refresh)
            refresh.end('}')
          } else {
            await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada')
            await expect(oldCourse).toHaveCount(0)
          }
          const access =
            scenario === 'successful refresh'
              ? 'renewed-admin'
              : scenario === 'closed tab'
                ? 'expired-admin-access'
                : undefined
          expect(server.writes).toEqual([{ operation: 'login', access }])
          await expect.poll(accessCookie).toBe('student-access')
        }

        for (const tab of [changingTab, page]) {
          if (tab.isClosed()) continue
          await tab.reload()
          if (logout) await expect(adminEntry(tab)).toBeVisible()
          else await expect(tab.getByRole('heading', { level: 1 })).toContainText('Ada')
        }
        expect(await accessCookie()).toBe(logout ? undefined : 'student-access')
      } finally {
        await server.close()
      }
    })
  }
})
