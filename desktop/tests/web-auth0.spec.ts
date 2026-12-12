import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test'
import { storageKeys } from '../../web/src/storageKeys'
import { codeForPeriod } from '../../web/src/student/classCode'
import type { StudentAttendance } from '../../web/src/student/history/studentAttendancesApi'
import { exampleStudent } from '../../web/src/student/studentExample'
import { FakeAdminServer, routeAdminApi } from './adminApiFake'
import { mockStudentAttendances } from './studentHistoryTestData'

const apiPath = /\/api\/auth\/(login|me|refresh|logout)$/

type WebProfile = 'admin' | 'student'
type WebSession = { email: string; profile: WebProfile }
type MockSessionState = { session: WebSession | null; logoutFails: boolean }

const mockSessions = new WeakMap<BrowserContext, MockSessionState>()

async function mockWebSession(context: BrowserContext): Promise<MockSessionState> {
  const state: MockSessionState = { session: null, logoutFails: false }
  mockSessions.set(context, state)
  const adminApi = new FakeAdminServer()
  await routeAdminApi(context, adminApi)
  const withPerson = (session: WebSession): WebSession & { person: unknown } => ({
    ...session,
    person: adminApi.sessionPerson(session.email)
  })
  await context.route(apiPath, async (route: Route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname.endsWith('/login')) {
      const credentials = route.request().postDataJSON() as { email?: string; password?: string }
      const email = credentials.email?.trim().toLowerCase()
      const profile =
        email === 'profesor@atempo.test'
          ? 'admin'
          : email === 'ada.lopez@clase.test'
            ? 'student'
            : null
      if (profile === null || credentials.password !== 'auth0-password') {
        await route.fulfill({ status: 401, json: { code: 'INVALID_CREDENTIALS' } })
        return
      }
      state.session = { email: email!, profile }
      await route.fulfill({
        status: 200,
        json: withPerson(state.session),
        headers: {
          'set-cookie':
            'atempo_access=test-access; Path=/; HttpOnly; SameSite=Lax, atempo_refresh=test-refresh; Path=/; HttpOnly; SameSite=Lax, atempo_identity=test-identity; Path=/; HttpOnly; SameSite=Lax'
        }
      })
      return
    }
    if (pathname.endsWith('/me')) {
      const cookie = route.request().headers().cookie ?? ''
      const hasSessionCookie = /(?:^|;\s*)atempo_access=test-access(?:;|$)/.test(cookie)
      await route.fulfill({
        status: state.session === null || !hasSessionCookie ? 401 : 200,
        json: state.session === null || !hasSessionCookie ? {} : withPerson(state.session)
      })
      return
    }
    if (pathname.endsWith('/refresh')) {
      const cookie = route.request().headers().cookie ?? ''
      const hasRefresh = /(?:^|;\s*)atempo_refresh=test-refresh(?:;|$)/.test(cookie)
      await route.fulfill({
        status: state.session === null || !hasRefresh ? 401 : 200,
        json: {},
        headers: {
          'set-cookie':
            'atempo_access=test-access; Path=/; HttpOnly; SameSite=Lax, atempo_refresh=test-refresh; Path=/; HttpOnly; SameSite=Lax'
        }
      })
      return
    }
    if (state.logoutFails) {
      await route.abort('failed')
      return
    }
    state.session = null
    await route.fulfill({ status: 200, json: { success: true } })
  })
  return state
}

async function signIn(page: Page, email: string): Promise<void> {
  await page.getByLabel('Correo', { exact: true }).fill(email)
  await page.getByLabel('Contraseña', { exact: true }).fill('auth0-password')
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
}

// POST /check-ins del router: cada prueba dice qué responde. Guarda los códigos que recibe.
type CheckInAnswer = ({ json: unknown } | { body: string }) & {
  status: number
  savedAttendance?: StudentAttendance
}

async function mockCheckIns(
  context: BrowserContext,
  answer: (code: string) => CheckInAnswer
): Promise<string[]> {
  const received: string[] = []
  const saved: StudentAttendance[] = []
  await mockStudentAttendances(context, saved)
  await context.route(/\/api\/check-ins$/, async (route) => {
    const { code } = route.request().postDataJSON() as { code: string }
    received.push(code)
    const { savedAttendance, ...response } = answer(code)
    if (savedAttendance === undefined) return route.fulfill(response)
    saved[0] = savedAttendance
    await route.fulfill({
      ...response,
      headers: {
        'X-Atempo-CheckIn-Session': encodeURIComponent(savedAttendance.sessionId),
        'X-Atempo-CheckIn-Date': savedAttendance.date
      }
    })
  })
  return received
}

function checkInRecord(status: 'present' | 'late', checkedInAt: Date): CheckInAnswer {
  const timestamp = checkedInAt.toISOString()
  const date = timestamp.slice(0, 10)
  return {
    status: 201,
    savedAttendance: { sessionId: `session-${date}`, date, checkedInAt: timestamp, status },
    json: {
      studentId: 'student-ada-lopez',
      name: 'Ada López',
      status,
      checkedInAt: timestamp,
      updatedBy: 'student-ada-lopez',
      updatedAt: timestamp,
      reason: null
    }
  }
}

function checkInError(status: number, code: string): CheckInAnswer {
  return { status, json: { statusCode: status, code, message: code } }
}

test.beforeEach(async ({ context }) => {
  await mockWebSession(context)
  await mockStudentAttendances(context, [])
})

test('Auth0 profiles enter their own web area and cannot open the other profile routes', async ({
  page
}) => {
  await page.goto('/')
  await signIn(page, 'ada.lopez@clase.test')
  await expect(page).toHaveURL(/\/student\/dashboard/)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada')
  await page.goto('/admin')
  await expect(page).toHaveURL(/\/student\/dashboard/)
  await page.getByLabel('Cuenta', { exact: true }).click()
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByLabel('Correo', { exact: true })).toBeVisible()

  await page.goto('/admin')
  await signIn(page, 'profesor@atempo.test')
  await expect(page.getByRole('navigation', { name: 'Administración' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Ventura')
  await page.goto('/student/dashboard')
  await expect(page).toHaveURL(/\/admin/)
})

test('rejects an unknown account with a generic error and keeps password out of browser storage', async ({
  page
}) => {
  await page.goto('/')
  await signIn(page, 'unknown@example.test')
  await expect(page.getByRole('alert')).toContainText(/correo o la contraseña/i)
  await expect(page).toHaveURL(/\/$/)
  const storage = await page.evaluate(() => ({
    local: JSON.stringify(localStorage),
    session: JSON.stringify(sessionStorage),
    cookies: document.cookie
  }))
  expect(JSON.stringify(storage)).not.toContain('auth0-password')
  expect(JSON.stringify(storage)).not.toContain('accessToken')
  expect(JSON.stringify(storage)).not.toContain('refreshToken')
})

test('restores the server session after reload and logs out across protected routes', async ({
  page,
  context
}) => {
  await page.goto('/admin')
  await signIn(page, 'profesor@atempo.test')
  await expect(page.getByRole('navigation', { name: 'Administración' })).toBeVisible()
  const browserState = await page.evaluate(() => ({
    local: JSON.stringify(localStorage),
    session: JSON.stringify(sessionStorage),
    cookies: document.cookie
  }))
  expect(JSON.stringify(browserState)).not.toMatch(
    /test-access|test-refresh|accessToken|refreshToken/
  )
  expect(JSON.stringify(browserState)).not.toContain('auth0-password')
  await page.reload()
  await expect(page.getByRole('navigation', { name: 'Administración' })).toBeVisible()
  const secondTab = await context.newPage()
  await secondTab.goto('/admin')
  await expect(secondTab.getByRole('navigation', { name: 'Administración' })).toBeVisible()
  await secondTab.close()
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Administración' })).toBeVisible()
  await page.goto('/admin/people')
  await expect(page.getByRole('heading', { level: 1, name: 'Administración' })).toBeVisible()
})

test('keeps a pending class QR check-in through Ada login', async ({ page }) => {
  const scannedAt = new Date('2026-11-25T10:00:00+01:00')
  await page.clock.install({ time: scannedAt })
  const period = Math.floor(scannedAt.getTime() / 30_000)
  const code = codeForPeriod('ATEMPO-CLASE-1109', period)
  const arrival = '09:00'
  const received = await mockCheckIns(page.context(), () => checkInRecord('late', scannedAt))

  await page.goto(`/student/check-in?code=ATEMPO-CLASE-1109-${code}`)
  await expect(page.getByText('Entra para registrar tu asistencia.')).toBeVisible()
  expect(received).toEqual([])
  await signIn(page, 'ada.lopez@clase.test')
  await expect(page).toHaveURL(/\/student\/registered/)
  await expect(page.getByRole('heading', { level: 1, name: 'Disfruta la clase' })).toBeVisible()
  await expect(page.getByText(arrival, { exact: true })).toBeVisible()
  expect(received).toEqual([code])
})

test.describe('class QR check-in through the router', () => {
  const scannedAt = new Date('2026-11-25T09:04:00+01:00')
  const qr = '/student/check-in?code=ATEMPO-CLASE-1109-123456'
  const savedAccounts = [exampleStudent]

  async function seedCheckInHistory(page: Page): Promise<void> {
    await page.evaluate(({ key, accounts }) => localStorage.setItem(key, accounts), {
      key: storageKeys.accounts,
      accounts: JSON.stringify(savedAccounts)
    })
  }

  async function expectAccountsUnchanged(page: Page): Promise<void> {
    const accounts = await page.evaluate(
      (key) => JSON.parse(localStorage[key]),
      storageKeys.accounts
    )
    expect(accounts).toEqual(savedAccounts)
  }

  test.beforeEach(async ({ page }) => {
    await page.clock.install({ time: scannedAt })
    await page.goto('/')
    await signIn(page, 'ada.lopez@clase.test')
    await expect(page).toHaveURL(/\/student\/dashboard/)
  })

  test('registers the arrival with the time and status the server decides', async ({ page }) => {
    const received = await mockCheckIns(page.context(), (code) => ({
      ...checkInRecord('present', scannedAt),
      status: code === '123456' ? 201 : 200
    }))
    await page.goto(qr)
    await expect(page.getByRole('heading', { level: 1, name: 'Disfruta la clase' })).toBeVisible()
    await expect(page.getByText('08:04', { exact: true })).toBeVisible()
    expect(received).toEqual(['123456'])
    await page.getByRole('link', { name: 'Volver al inicio', exact: true }).click()
    await page.goto(qr.replace('123456', '654321'))
    await expect(page).toHaveURL(/\/student\/dashboard/)
    await expect(
      page.getByText('Ya estás dentro desde las 08:04. Disfruta la clase.')
    ).toBeVisible()
  })

  const arrival = { status: 'present', checkedInAt: scannedAt.toISOString() }
  const invalidAnswers: [string, CheckInAnswer][] = [
    ['malformed JSON', { status: 200, body: '{' }],
    ['an array', { status: 200, json: [] }],
    ['a missing arrival time', { status: 200, json: { status: 'present' } }],
    ['a missing status', { status: 201, json: { checkedInAt: arrival.checkedInAt } }],
    ['an unknown status', { status: 200, json: { ...arrival, status: 'unknown' } }],
    ['a pending mark', { status: 200, json: { status: 'pending', checkedInAt: null } }],
    ['an absence with a time', { status: 200, json: { ...arrival, status: 'absent' } }],
    ['a new mark without a time', { status: 201, json: { ...arrival, checkedInAt: null } }],
    ['an invalid date', { status: 201, json: { ...arrival, checkedInAt: '2026-02-30T08:00:00Z' } }],
    ['an invalid hour', { status: 201, json: { ...arrival, checkedInAt: '2026-11-25T24:00:00Z' } }],
    ['an invalid revision time', { status: 200, json: { ...arrival, updatedAt: 'yesterday' } }],
    ['an unsupported success status', { status: 202, json: arrival }]
  ]

  for (const [description, answer] of invalidAnswers) {
    test(`rejects ${description} and preserves the saved accounts`, async ({ page }) => {
      await seedCheckInHistory(page)
      await mockCheckIns(page.context(), () => answer)
      await page.goto(qr)

      await expect(page.getByRole('heading', { name: /no se ha podido registrar/i })).toBeVisible()
      await expectAccountsUnchanged(page)
    })
  }

  for (const status of ['present', 'late', 'absent']) {
    test(`preserves the saved accounts for a prior ${status} mark without a time`, async ({
      page
    }) => {
      await seedCheckInHistory(page)
      await mockCheckIns(page.context(), () => ({
        status: 200,
        json: { status, checkedInAt: null }
      }))
      await page.goto(qr)

      await expect(page.getByRole('heading', { name: /ya ha pasado lista/i })).toBeVisible()
      await expectAccountsUnchanged(page)
    })
  }

  test('shows a timed prior mark with its server status and a null revision in history', async ({
    page
  }) => {
    const savedAttendance: StudentAttendance = {
      sessionId: 'session-late',
      date: '2026-11-25',
      checkedInAt: '2026-11-25T09:04:00+01:00',
      status: 'late'
    }
    await mockCheckIns(page.context(), () => ({
      status: 200,
      json: {
        status: savedAttendance.status,
        checkedInAt: savedAttendance.checkedInAt,
        updatedAt: null
      },
      savedAttendance
    }))
    await page.goto(qr)

    await expect(page).toHaveURL(/\/student\/dashboard/)
    await expect(page.getByText(/ya estás dentro desde las 09:04/i)).toBeVisible()
    await page.getByRole('link', { name: 'Resumen', exact: true }).click()
    const row = page.getByRole('row').filter({ hasText: '09:04' })
    await expect(row.getByRole('cell', { name: 'Tarde' })).toBeVisible()
  })

  test('accepts a space-separated check-in timestamp and shows the latest server mark in history', async ({
    page
  }) => {
    await seedCheckInHistory(page)
    const arrival: StudentAttendance = {
      sessionId: 'session-corrected',
      date: '2026-11-25',
      status: 'late',
      checkedInAt: '2026-11-24 23:42:00-08:00'
    }
    const persisted = [arrival]
    await mockCheckIns(page.context(), () => ({
      status: 200,
      json: {
        status: arrival.status,
        checkedInAt: arrival.checkedInAt,
        updatedAt: '2026-11-25T08:02:00.001Z'
      }
    }))
    await mockStudentAttendances(page.context(), persisted)

    await page.goto('/student/scan?escribir=true')
    await page.getByLabel('Código de la clase', { exact: true }).fill('123456')
    await page.getByRole('button', { name: 'Registrar', exact: true }).click()
    await expect(page.getByText(/ya estás dentro desde las 23:42/i)).toBeVisible()
    await page.getByRole('link', { name: 'Cerrar', exact: true }).click()
    await page.getByRole('link', { name: 'Resumen', exact: true }).click()
    const previousMark = page.getByRole('row').filter({ hasText: '23:42' })
    await expect(previousMark.getByRole('cell', { name: 'Tarde' })).toBeVisible()

    persisted[0] = { ...arrival, status: 'present', checkedInAt: '2026-11-25T07:39:00Z' }
    await page.reload()
    await expect(previousMark).toHaveCount(0)
    const correctedMark = page.getByRole('row').filter({ hasText: '07:39' })
    await expect(correctedMark.getByRole('cell', { name: 'Presente' })).toBeVisible()
    await expectAccountsUnchanged(page)
  })

  for (const [description, body] of [
    ['empty', ''],
    ['malformed', '{']
  ]) {
    test(`retries the QR after signing in again for a 401 with ${description} content`, async ({
      page
    }) => {
      const answers = [{ status: 401, body }, checkInRecord('present', scannedAt)]
      const received = await mockCheckIns(page.context(), () => answers.shift()!)
      await page.goto(qr)
      await expect(page.getByText(/entra para registrar tu asistencia/i)).toBeVisible()
      await signIn(page, exampleStudent.email)
      await expect(page).toHaveURL(/\/student\/registered/)
      expect(received).toEqual(['123456', '123456'])
    })
  }

  for (const [code, status, heading] of [
    ['CHECK_IN_CODE_EXPIRED', 400, 'Este QR ya no vale'],
    ['CHECK_IN_CODE_INVALID', 400, 'Este QR no es de tu clase'],
    ['STUDENT_NOT_ENROLLED', 404, 'No estás en esta clase'],
    ['SERVICE_UNAVAILABLE', 503, 'No se ha podido registrar']
  ] as const) {
    test(`shows its own screen when the server answers ${code}`, async ({ page }) => {
      await mockCheckIns(page.context(), () => checkInError(status, code))
      await page.goto(qr)
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Escribir el código' })).toBeVisible()
    })
  }

  // Las capturas se hacen en macOS, como las de Electron: en Linux cambian las fuentes.
  test('matches the not enrolled screen at 390 px', async ({ page }) => {
    test.skip(process.platform !== 'darwin', 'Las capturas de referencia son de macOS.')
    await page.setViewportSize({ width: 390, height: 844 })
    await mockCheckIns(page.context(), () => checkInError(404, 'STUDENT_NOT_ENROLLED'))
    await page.goto(qr)
    await expect(
      page.getByRole('heading', { level: 1, name: 'No estás en esta clase' })
    ).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    await expect(page).toHaveScreenshot('web-check-in-not-enrolled-390.png', {
      animations: 'disabled',
      fullPage: true
    })
  })

  test('a typed code goes to the server and its error stays on the scan screen', async ({
    page
  }) => {
    const answers = [checkInError(400, 'CHECK_IN_CODE_EXPIRED'), checkInRecord('late', scannedAt)]
    const received = await mockCheckIns(page.context(), () => answers.shift()!)
    await page.goto('/student/scan?escribir=true')
    const field = page.getByLabel('Código de la clase', { exact: true })
    await field.fill('111111')
    await page.getByRole('button', { name: 'Registrar', exact: true }).click()
    await expect(
      page.getByText('Ese código no vale ahora. Prueba con el que se ve en la pantalla de clase.')
    ).toBeVisible()
    await field.fill('222222')
    await page.getByRole('button', { name: 'Registrar', exact: true }).click()
    await expect(page).toHaveURL(/\/student\/registered/)
    expect(received).toEqual(['111111', '222222'])
  })
})

test('keeps the authenticated area open when the router cannot complete logout', async ({
  page,
  context
}) => {
  const mockSession = mockSessions.get(context)!
  await page.goto('/admin')
  await signIn(page, 'profesor@atempo.test')
  await expect(page.getByRole('navigation', { name: 'Administración' })).toBeVisible()
  mockSession.logoutFails = true
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
  await expect(page.getByRole('navigation', { name: 'Administración' })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('No se pudo cerrar la sesión')
  mockSession.logoutFails = false
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Administración' })).toBeVisible()

  await page.goto('/')
  await signIn(page, 'ada.lopez@clase.test')
  await expect(page).toHaveURL(/\/student\/dashboard/)
  mockSession.logoutFails = true
  await page.getByLabel('Cuenta', { exact: true }).click()
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada')
  await expect(page.getByRole('alert')).toContainText('No se pudo cerrar la sesión')
  mockSession.logoutFails = false
  await page.getByLabel('Cuenta', { exact: true }).click()
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
})

// Crear cuenta ya registra la organización en la API (#238); sus pruebas están en admin-web.spec.ts.
test('blocks invitation activation', async ({ page }) => {
  await page.goto('/?invitation=731905')
  await expect(page.getByRole('status')).toContainText(/todavía no está disponible/i)
  await expect(page.getByLabel('Documento de identidad', { exact: true })).toHaveCount(0)
})
