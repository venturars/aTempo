import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchHiddenElectron } from './helpers/electron'
import { startStub } from './helpers/routerStub'

const token = Buffer.alloc(32, 7).toString('base64url')
const link = `atempo://invite#token=${token}`
const email = 'teacher@invitation.test'
const password = 'invitation-test-password'
const authorization = 'Bearer fixture-teacher-access'
const person = {
  id: '84dbec52-b580-4790-9bb0-2235b9294a06',
  organization_id: '497f515e-7359-423a-bacb-d06037b8c2bd',
  first_name: 'Lucía',
  last_name: 'Ramos',
  email,
  roles: ['teacher'],
  invitation_status: 'active'
}

async function enterCredentials(page: Page): Promise<void> {
  await page.getByLabel('Correo', { exact: true }).fill(email)
  await page.getByLabel('Contraseña', { exact: true }).fill(password)
}

async function openNativeLink(app: ElectronApplication): Promise<void> {
  const handled = await app.evaluate(({ app }, url) => {
    let prevented = false
    const event = {
      preventDefault: () => {
        prevented = true
      }
    }
    app.emit('open-url', event, url)
    return prevented
  }, link)
  expect(handled).toBe(true)
}

test('opens an invitation at launch and while running, then activates an Auth0 teacher', async () => {
  test.skip(process.platform !== 'darwin', 'The hidden Electron harness runs on macOS.')
  let registered = false
  let verified = false
  let active = false
  const stub = await startStub((request) => {
    if (request.url === '/auth/invitations/register') {
      registered = true
      return { status: 201, body: null }
    }
    if (request.url === '/auth/login') {
      return registered
        ? { status: 200, body: { accessToken: 'fixture-teacher-access' } }
        : { status: 401, body: { code: 'INVALID_CREDENTIALS' } }
    }
    if (request.url === '/auth/invitations/redeem' && request.authorization === authorization) {
      if (!verified) return { status: 403, body: { code: 'FORBIDDEN' } }
      if (active) return { status: 409, body: { code: 'INVITATION_ALREADY_USED' } }
      active = true
      return { status: 200, body: person }
    }
    if (request.url === '/auth/me' && request.authorization === authorization) {
      return { status: 200, body: { email, person: active ? person : null } }
    }
    return { status: 200, body: [] }
  })
  const originalUrl = process.env.ATEMPO_API_ROUTER_URL
  process.env.ATEMPO_API_ROUTER_URL = stub.url
  try {
    const app = await launchHiddenElectron([link])
    try {
      const page = await app.firstWindow()
      const heading = page.getByRole('heading', { name: 'Aceptar invitación', exact: true })
      await expect(heading).toBeVisible()
      expect(page.url()).not.toContain(token)
      const prompt = await page.evaluate(() => window.api.invitation.current())
      expect(prompt).toEqual({ id: expect.any(Number), state: 'ready' })
      await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
      expect(stub.requests).toEqual([])

      await openNativeLink(app)
      await expect(heading).toBeVisible()
      await page.getByRole('button', { name: 'Crear cuenta', exact: true }).click()
      await enterCredentials(page)
      await page.getByRole('button', { name: 'Crear cuenta', exact: true }).click()
      await expect(page.getByRole('status')).toContainText(/verifica tu correo/i)
      expect(stub.requests).toEqual([
        {
          url: '/auth/invitations/register',
          method: 'POST',
          authorization: null,
          body: { email, password }
        }
      ])

      await enterCredentials(page)
      await page.getByRole('button', { name: 'Entrar y aceptar' }).click()
      await expect(page.getByRole('alert')).toContainText(/verificado/i)
      expect(active).toBe(false)
      expect(page.url()).not.toContain('/teacher/panel')
      expect(stub.requests.some(({ url }) => url === '/auth/me')).toBe(false)

      verified = true
      await enterCredentials(page)
      await page.getByRole('button', { name: 'Entrar y aceptar' }).click()
      await expect(page).toHaveURL(/#\/teacher\/panel$/)
      await expect(page.getByRole('heading', { name: 'Panel docente' })).toBeVisible()
      await expect(page.getByRole('status')).toContainText('La asistencia de tu organización')
      expect(
        stub.requests.some(({ url }) => url.startsWith('/sessions') || url.startsWith('/courses'))
      ).toBe(false)
      expect(active).toBe(true)
      const redeemRequests = stub.requests.filter(({ url }) => url === '/auth/invitations/redeem')
      expect(redeemRequests).toEqual(
        Array.from({ length: 2 }, () => ({
          url: '/auth/invitations/redeem',
          method: 'POST',
          authorization,
          body: { token }
        }))
      )
      expect(page.url()).not.toContain(token)
      expect(await page.evaluate(() => window.api.invitation.current())).toBeNull()
    } finally {
      await app.close()
    }
  } finally {
    if (originalUrl === undefined) delete process.env.ATEMPO_API_ROUTER_URL
    else process.env.ATEMPO_API_ROUTER_URL = originalUrl
    await stub.close()
  }
})
