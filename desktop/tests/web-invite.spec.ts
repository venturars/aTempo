import { expect, test, type BrowserContext, type Page } from '@playwright/test'

const token = Buffer.alloc(32, 7).toString('base64url')
const link = `/#invite=${token}`
const password = 'invitation-test-password'

class InvitationRouter {
  readonly requests: { operation: string; body: unknown }[] = []
  verified = true
  active = false
  failure: { status: number; code: string } | undefined
  readonly email: string
  readonly person

  constructor(readonly role: 'student' | 'teacher') {
    this.email = `${role}@invitation.test`
    this.person = {
      id: '84dbec52-b580-4790-9bb0-2235b9294a06',
      organization_id: '497f515e-7359-423a-bacb-d06037b8c2bd',
      email: this.email,
      first_name: 'Lucía',
      last_name: 'Ramos',
      identification_document: '11223344C',
      birth_date: null,
      phone: null,
      roles: [role],
      invitation_status: 'active'
    }
  }

  async install(context: BrowserContext): Promise<void> {
    await context.route('**/api/students/me/next-scheduled-session?*', (route) =>
      route.fulfill({ json: { session: null, open_sessions: [] } })
    )
    await context.route(/\/api\/students\/me\/(attendances|notices)$/, (route) =>
      route.fulfill({
        json: [],
        headers: { 'X-Atempo-Student-Email': encodeURIComponent(this.email) }
      })
    )
    await context.route(/\/api\/auth\//, async (route) => {
      const request = route.request()
      const operation = new URL(request.url()).pathname.slice('/api/auth/'.length)
      const body: unknown = request.postDataJSON()
      this.requests.push({ operation, body })
      const headers = await request.allHeaders()
      const signedIn = headers.cookie?.includes('atempo_access=fixture') ?? false
      const session = { email: this.email, profile: this.role, person: this.person }
      if (operation === 'invitations/register') {
        this.verified = false
        return route.fulfill({ status: 201 })
      }
      if (operation === 'invitations/login') {
        const failure =
          this.failure ?? (this.verified ? undefined : { status: 403, code: 'FORBIDDEN' })
        if (failure) return route.fulfill({ status: failure.status, json: { code: failure.code } })
        if (this.active)
          return route.fulfill({ status: 409, json: { code: 'INVITATION_ALREADY_USED' } })
        this.active = true
        return route.fulfill({
          json: this.person,
          headers: { 'Set-Cookie': 'atempo_access=fixture; Path=/; HttpOnly; SameSite=Lax' }
        })
      }
      if (operation === 'login' && this.active) {
        return route.fulfill({
          json: session,
          headers: { 'Set-Cookie': 'atempo_access=fixture; Path=/; HttpOnly; SameSite=Lax' }
        })
      }
      if (operation === 'invitations/identity') {
        if (headers.cookie?.includes('atempo_access=other')) {
          return route.fulfill({ json: { email: 'other@invitation.test' } })
        }
        if (signedIn && this.verified) return route.fulfill({ json: { email: this.email } })
        return route.fulfill({ status: 403, json: { code: 'FORBIDDEN' } })
      }
      if (operation === 'invitations/redeem' && signedIn) {
        if (this.active) {
          return route.fulfill({ status: 409, json: { code: 'INVITATION_ALREADY_USED' } })
        }
        const failure =
          this.failure ?? (this.verified ? undefined : { status: 403, code: 'FORBIDDEN' })
        if (failure) return route.fulfill({ status: failure.status, json: { code: failure.code } })
        this.active = true
        return route.fulfill({ json: this.person })
      }
      if (operation === 'me' && signedIn && this.active) return route.fulfill({ json: session })
      if (operation === 'me' && signedIn) {
        return route.fulfill({ json: { email: this.email, person: null } })
      }
      return route.fulfill({ status: 401, json: { code: 'WEB_PROFILE_UNAVAILABLE' } })
    })
  }

  invitationRequests(): { operation: string; body: unknown }[] {
    return this.requests.filter(
      ({ operation }) =>
        operation.startsWith('invitations/') && operation !== 'invitations/identity'
    )
  }
}

async function enterCredentials(page: Page, email: string): Promise<void> {
  await page.getByLabel('Correo', { exact: true }).fill(email)
  await page.getByLabel('Contraseña', { exact: true }).fill(password)
}

async function accept(page: Page, email: string): Promise<void> {
  await enterCredentials(page, email)
  await page.getByRole('button', { name: 'Entrar y aceptar' }).click()
}

test('removes the fragment, lets an existing student resume, and opens an active session', async ({
  context,
  page
}) => {
  const router = new InvitationRouter('student')
  await router.install(context)
  await page.goto(link)
  await expect(page.getByRole('heading', { name: 'Acepta tu invitación' })).toBeVisible()
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('link', { name: 'Abrir en aTempo' })).toHaveAttribute(
    'href',
    `atempo://invite#token=${token}`
  )
  await page.getByRole('button', { name: 'Cancelar' }).click()
  await expect(page.getByRole('heading', { name: 'Hola de nuevo' })).toBeVisible()
  expect(router.invitationRequests()).toEqual([])
  expect(router.active).toBe(false)

  await page.goto(link)
  await accept(page, router.email)
  await expect(page).toHaveURL('/student/dashboard')
  expect(router.invitationRequests()).toEqual([
    { operation: 'invitations/login', body: { email: router.email, password, token } }
  ])
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
  expect(storage).not.toContain(token)
  expect(storage).not.toContain(password)
  await page.reload()
  await expect(page).toHaveURL('/student/dashboard')
})

test('a new teacher verifies the Auth0 account and opens the desktop handoff', async ({
  context,
  page
}) => {
  const router = new InvitationRouter('teacher')
  await router.install(context)
  await page.goto(link)
  await page.getByRole('button', { name: 'Necesito crear una cuenta' }).click()
  await enterCredentials(page, router.email)
  await page.getByRole('button', { name: 'Crear cuenta', exact: true }).click()
  await expect(page.getByRole('status')).toContainText(/verifica tu correo/i)
  expect(router.invitationRequests()).toEqual([
    { operation: 'invitations/register', body: { email: router.email, password } }
  ])
  await accept(page, router.email)
  await expect(page.getByRole('alert')).toContainText(/correo verificado/i)
  expect(router.active).toBe(false)
  await expect(page.getByRole('heading', { name: 'Panel docente' })).toHaveCount(0)

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Hola de nuevo' })).toBeVisible()
  await page.goto(link)
  await page.getByRole('button', { name: 'Cancelar' }).click()
  await expect(page.getByRole('heading', { name: 'Hola de nuevo' })).toBeVisible()
  await page.goto(link)
  router.verified = true
  await accept(page, router.email)
  await expect(page.getByRole('heading', { name: 'Panel docente' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Abrir en aTempo' })).toHaveAttribute(
    'href',
    'atempo://open'
  )
  await page.goto('/admin')
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('heading', { name: 'Panel docente' })).toBeVisible()
})

test('an invited student without enrollment sees the server rejection when sending a notice', async ({
  context,
  page
}) => {
  const router = new InvitationRouter('student')
  const noticeRequests: unknown[] = []
  await router.install(context)
  await context.route(/\/api\/students\/me\/notices$/, async (route) => {
    if (route.request().method() === 'POST') {
      noticeRequests.push(route.request().postDataJSON())
      return route.fulfill({ status: 403, json: { code: 'STUDENT_NOT_ENROLLED' } })
    }
    return route.fallback()
  })
  await page.goto(link)
  await accept(page, router.email)
  await expect(page).toHaveURL('/student/dashboard')
  await expect(page.getByText('No tienes próximas clases programadas.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Registrar asistencia' })).toHaveCount(0)
  await page.goto('/student/notice')
  await page.getByRole('button', { name: 'No puedo ir' }).click()
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('No estás matriculado')
  await expect(page).toHaveURL('/student/notice')
  await expect(page.getByText('Gracias por avisar')).toHaveCount(0)
  expect(noticeRequests).toEqual([
    expect.objectContaining({
      kind: 'absence',
      expected_email: router.email
    })
  ])
})

test('a rejected invitation leaves an existing browser session intact', async ({
  context,
  page
}) => {
  const router = new InvitationRouter('student')
  router.active = true
  router.failure = { status: 409, code: 'INVITATION_EXPIRED' }
  await router.install(context)
  await page.goto('/')
  await enterCredentials(page, router.email)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page).toHaveURL('/student/dashboard')
  const before = await context.cookies()
  await page.goto(link)
  await accept(page, 'other@invitation.test')
  await expect(page.getByRole('alert')).toContainText(/ha caducado/i)
  expect(await context.cookies()).toEqual(before)
  await page.getByRole('button', { name: 'Volver al inicio de sesión' }).click()
  await expect(page).toHaveURL('/student/dashboard')
})

test('does not consume an invitation when another tab changes the account', async ({
  context,
  page
}) => {
  const router = new InvitationRouter('student')
  router.active = true
  await router.install(context)
  let consumed = false
  await context.route(/\/api\/auth\/(?:login|invitations\/redeem)$/, async (route) => {
    const operation = new URL(route.request().url()).pathname.split('/').pop()
    if (operation === 'login') {
      const body = route.request().postDataJSON() as { email: string }
      if (body.email === router.email) return route.fallback()
      return route.fulfill({
        status: 204,
        headers: { 'Set-Cookie': 'atempo_access=other; Path=/; HttpOnly; SameSite=Lax' }
      })
    }
    const headers = await route.request().allHeaders()
    const body = route.request().postDataJSON() as { expected_email: string }
    if (headers.cookie?.includes('atempo_access=other') && body.expected_email === router.email) {
      return route.fulfill({ status: 409, json: { code: 'WEB_SESSION_CHANGED' } })
    }
    consumed = true
    return route.fulfill({ json: router.person })
  })
  await page.goto('/')
  await enterCredentials(page, router.email)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page).toHaveURL('/student/dashboard')
  await page.goto(link)
  const acceptCurrent = page.getByRole('button', { name: new RegExp(router.email) })
  await expect(acceptCurrent).toBeVisible()
  const otherTab = await context.newPage()
  await otherTab.goto('/')
  await otherTab.evaluate(() =>
    fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'other@invitation.test', password: 'another-password' })
    })
  )
  await acceptCurrent.click()
  await expect(page.getByRole('alert')).toContainText(/entra con tu cuenta/i)
  expect(consumed).toBe(false)
})

for (const { status, code, message } of [
  { status: 404, code: 'NOT_FOUND', message: /no es válido/i },
  { status: 409, code: 'INVITATION_EXPIRED', message: /ha caducado/i },
  { status: 409, code: 'INVITATION_ALREADY_USED', message: /ya se ha usado/i }
]) {
  test(`shows ${code} without opening a role`, async ({ context, page }) => {
    const router = new InvitationRouter('student')
    router.failure = { status, code }
    await router.install(context)
    await page.goto(link)
    await accept(page, router.email)
    await expect(page.getByRole('alert')).toContainText(message)
    expect(router.active).toBe(false)
    await expect(page).toHaveURL('/')
    await page.getByRole('button', { name: 'Volver al inicio de sesión' }).click()
    await expect(page.getByRole('heading', { name: 'Hola de nuevo' })).toBeVisible()
  })
}

test('rejects malformed links locally and keeps public signup closed', async ({
  context,
  page
}) => {
  const router = new InvitationRouter('student')
  await router.install(context)
  await page.goto('/#invite=malformed')
  await expect(page.getByRole('alert')).toContainText(/no es válido/i)
  await expect(page).toHaveURL('/')
  expect(router.invitationRequests()).toEqual([])
  await page.goto('/sign-up')
  await expect(page.getByRole('heading', { level: 1, name: 'Hola de nuevo' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Crear cuenta', exact: true })).toHaveCount(0)
})
