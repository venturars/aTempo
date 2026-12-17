import { expect, type BrowserContext, type Page, type Route } from '@playwright/test'
import { storageKeys } from '../../web/src/storageKeys'
import { codeForPeriod } from '../../web/src/student/classCode'
import type { StudentAttendance } from '../../web/src/student/history/studentAttendancesApi'
import { exampleStudent } from '../../web/src/student/studentExample'
import { test } from './browserCheckInRouter'
import { FakeAdminServer, routeAdminApi } from './adminApiFake'
import {
  activeStudentPerson,
  mockStudentAttendances,
  studentHistoryHeaders
} from './studentHistoryTestData'
import { mockStudentNotices } from './studentNoticeTestData'

const apiPath = /\/api\/auth\/(login|me|check-in-session|refresh|logout)$/
const attemptId = expect.stringMatching(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
)
const studentEmail = 'ada.lopez@clase.test'
const studentPerson = activeStudentPerson(studentEmail, 'Ada', 'López')
const studentSession = { email: studentEmail, profile: 'student', person: null } as const

type WebProfile = 'admin' | 'student'
type WebSession = { email: string; profile: WebProfile }
type MockSessionState = {
  session: WebSession | null
  directoryUnavailable: boolean
  checkInSessionUnavailable: boolean
  logoutFails: boolean
  logoutRequests: number
}

const mockSessions = new WeakMap<BrowserContext, MockSessionState>()

async function mockWebSession(context: BrowserContext): Promise<MockSessionState> {
  const state: MockSessionState = {
    session: null,
    directoryUnavailable: false,
    checkInSessionUnavailable: false,
    logoutFails: false,
    logoutRequests: 0
  }
  mockSessions.set(context, state)
  await mockStudentNotices(context)
  const adminApi = new FakeAdminServer()
  await routeAdminApi(context, adminApi)
  const withPerson = (session: WebSession): WebSession & { person: unknown } => ({
    ...session,
    person: session.email === studentEmail ? studentPerson : adminApi.sessionPerson(session.email)
  })
  await context.route('**/api/students/me/next-scheduled-session?*', (route) =>
    route.fulfill({ json: { session: null, open_sessions: [] } })
  )
  await context.route(apiPath, async (route: Route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname.endsWith('/login')) {
      const credentials = route.request().postDataJSON() as { email?: string; password?: string }
      const email = credentials.email?.trim().toLowerCase()
      const profile =
        email === 'profesor@atempo.test' ? 'admin' : email === studentEmail ? 'student' : null
      if (profile === null || credentials.password !== 'auth0-password') {
        await route.fulfill({ status: 401, json: { code: 'INVALID_CREDENTIALS' } })
        return
      }
      state.session = { email: email!, profile }
      await route.fulfill({
        status: 200,
        json: withPerson(state.session),
        headers: {
          'set-cookie': 'atempo_access=test-access; Path=/; HttpOnly; SameSite=Lax'
        }
      })
      return
    }
    if (pathname.endsWith('/check-in-session') || pathname.endsWith('/me')) {
      const cookie = route.request().headers().cookie ?? ''
      const hasSessionCookie = /(?:^|;\s*)atempo_access=test-access(?:;|$)/.test(cookie)
      if (pathname.endsWith('/check-in-session')) {
        expect(route.request().method()).toBe('POST')
        if (state.checkInSessionUnavailable)
          return route.fulfill(checkInError(503, 'SERVICE_UNAVAILABLE'))
        if (state.session === null || !hasSessionCookie)
          return route.fulfill(checkInError(401, 'INVALID_TOKEN'))
        if (state.session.profile !== 'student')
          return route.fulfill(checkInError(403, 'CHECK_IN_STUDENT_REQUIRED'))
        return route.fulfill({ status: 200, json: { ...state.session, person: null } })
      }
      if (state.directoryUnavailable) return route.fulfill(checkInError(503, 'SERVICE_UNAVAILABLE'))
      if (state.session === null || !hasSessionCookie)
        return route.fulfill(checkInError(401, 'INVALID_TOKEN'))
      await route.fulfill({ status: 200, json: withPerson(state.session) })
      return
    }
    if (pathname.endsWith('/refresh')) {
      const cookie = route.request().headers().cookie ?? ''
      const hasRefresh = /(?:^|;\s*)atempo_refresh=test-refresh(?:;|$)/.test(cookie)
      const canRefresh = state.session !== null && hasRefresh
      await route.fulfill({
        status: canRefresh ? 200 : 401,
        json: canRefresh ? {} : { code: 'INVALID_CREDENTIALS' },
        headers: canRefresh
          ? { 'set-cookie': 'atempo_access=test-access; Path=/; HttpOnly; SameSite=Lax' }
          : undefined
      })
      return
    }
    state.logoutRequests += 1
    if (state.logoutFails) {
      await route.abort('failed')
      return
    }
    state.session = null
    await route.fulfill({ status: 200, json: { success: true } })
  })
  return state
}

// El servidor de desarrollo sirve la aplicación módulo a módulo: si la red cambia durante la
// carga, main.tsx no llega a ejecutarse. Cuando se ejecuta, pone data-theme en <html>.
async function tryToOpenApp(page: Page, path: string): Promise<Error | null> {
  try {
    await page.goto(path, { timeout: 8_000 })
    await expect(page.locator('html')).toHaveAttribute('data-theme', /.+/, { timeout: 2_000 })
    return null
  } catch (error) {
    return error as Error
  }
}

async function openAppRetryingOnce(page: Page, path: string): Promise<void> {
  const firstFailure = await tryToOpenApp(page, path)
  if (firstFailure === null) return
  console.warn(`Primer intento de carga de ${path} fallido: ${firstFailure.message}`)
  const secondFailure = await tryToOpenApp(page, path)
  if (secondFailure) {
    throw new Error(`La página ${path} no cargó tras dos intentos: ${secondFailure.message}`)
  }
}

async function withTimeLimit<Value>(wait: Promise<Value>, failure: string): Promise<Value> {
  const limit = Promise.withResolvers<never>()
  const timer = setTimeout(() => limit.reject(new Error(failure)), 15_000)
  try {
    return await Promise.race([wait, limit.promise])
  } finally {
    clearTimeout(timer)
  }
}

async function signIn(page: Page, email: string): Promise<void> {
  await page.getByLabel('Correo', { exact: true }).fill(email)
  await page.getByLabel('Contraseña', { exact: true }).fill('auth0-password')
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
}

async function openSignInTab(context: BrowserContext): Promise<Page> {
  const access = (await context.cookies()).find(({ name }) => name === 'atempo_access')!
  const signInTab = await context.newPage()
  await context.clearCookies({ name: 'atempo_access' })
  await openAppRetryingOnce(signInTab, '/')
  await expect(signInTab.getByLabel('Correo', { exact: true })).toBeVisible()
  await context.addCookies([access])
  return signInTab
}

async function readCodeOnceWithCamera(page: Page, code: string): Promise<void> {
  await page.addInitScript((rawValue) => {
    let read = false
    Object.defineProperty(window, 'BarcodeDetector', {
      value: class {
        async detect(): Promise<{ rawValue: string }[]> {
          if (read) return []
          read = true
          return [{ rawValue }]
        }
      }
    })
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: async () => new MediaStream() }
    })
    Object.defineProperty(HTMLVideoElement.prototype, 'readyState', { get: () => 2 })
    HTMLVideoElement.prototype.play = async () => {}
  }, code)
}

// POST /check-ins del router: cada prueba dice qué responde. Guarda los códigos que recibe.
type JsonCheckInAnswer = { status: number; json: unknown; savedAttendance?: StudentAttendance }
type CheckInAnswer = JsonCheckInAnswer | { status: number; body: string; savedAttendance?: never }

function classHeaders(attendance: StudentAttendance): Record<string, string> {
  return {
    'X-Atempo-CheckIn-Session': encodeURIComponent(attendance.sessionId),
    'X-Atempo-CheckIn-Date': attendance.date
  }
}

async function fulfillCheckIn(
  route: Route,
  { savedAttendance, ...response }: CheckInAnswer
): Promise<void> {
  await route.fulfill({
    ...response,
    headers: savedAttendance === undefined ? undefined : classHeaders(savedAttendance)
  })
}

async function mockCheckIns(
  context: BrowserContext,
  answer: (code: string) => CheckInAnswer,
  expectedEmail = studentEmail
): Promise<string[]> {
  const received: string[] = []
  const saved: StudentAttendance[] = []
  await mockStudentAttendances(context, saved)
  await context.route(/\/api\/check-ins$/, async (route) => {
    const body = route.request().postDataJSON() as { code: string }
    const { code } = body
    expect(body).toEqual({ code, expected_email: expectedEmail, attempt_id: attemptId })
    received.push(code)
    const response = answer(code)
    if (response.savedAttendance !== undefined) saved[0] = response.savedAttendance
    await fulfillCheckIn(route, response)
  })
  return received
}

function checkInRecord(
  status: 'present' | 'late',
  checkedInAt: Date,
  sessionId?: string
): JsonCheckInAnswer {
  const timestamp = checkedInAt.toISOString()
  const date = timestamp.slice(0, 10)
  return {
    status: 201,
    savedAttendance: {
      sessionId: sessionId ?? `session-${date}`,
      date,
      checkedInAt: timestamp,
      status
    },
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

function checkInError(status: number, code: string): JsonCheckInAnswer {
  return { status, json: { statusCode: status, code, message: code } }
}

async function mockMissingReceipt(page: Page): Promise<void> {
  await page.route('**/api/check-ins/receipt', (route) =>
    route.fulfill(checkInError(404, 'CHECK_IN_RECEIPT_NOT_FOUND'))
  )
}

async function legacyArrivals(page: Page): Promise<unknown[]> {
  return page.evaluate(
    ({ key, email }) => {
      const accounts = JSON.parse(localStorage.getItem(key) ?? '[]') as {
        email: string
        history: { date: string; arrival: string | null }[]
      }[]
      return (
        accounts
          .find((account) => account.email === email)
          ?.history.filter((entry) => entry.date === '2026-11-25') ?? []
      )
    },
    { key: storageKeys.accounts, email: studentEmail }
  )
}

async function expectHistoryMark(page: Page, time: string, status = 'Presente'): Promise<void> {
  const history = await page.context().newPage()
  try {
    await history.goto(new URL('/student/history', page.url()).href)
    const row = history.getByRole('row').filter({ hasText: time })
    await expect(row).toHaveCount(1)
    await expect(row.getByRole('cell', { name: status, exact: true })).toBeVisible()
  } finally {
    await history.close()
  }
}

async function savedCheckIn(page: Page): Promise<unknown> {
  return page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? 'null'),
    storageKeys.pendingCheckIn
  )
}

type HeldCheckIn = {
  requested: PromiseWithResolvers<void>
  release: PromiseWithResolvers<void>
}

async function delayCheckIns(
  page: Page,
  count: number,
  scannedAt: Date,
  repeat?: CheckInAnswer,
  sessionId?: string
): Promise<{ requests: { attempt_id: string }[]; held: HeldCheckIn[] }> {
  const requests: { attempt_id: string }[] = []
  const held = Array.from({ length: count }, () => ({
    requested: Promise.withResolvers<void>(),
    release: Promise.withResolvers<void>()
  }))
  const saved: StudentAttendance[] = []
  await mockStudentAttendances(page.context(), saved)
  await mockMissingReceipt(page)
  await page.route('**/api/check-ins', async (route) => {
    expect(route.request().method()).toBe('POST')
    const index = requests.length
    const attempt = held[index]
    requests.push(route.request().postDataJSON())
    if (attempt) {
      attempt.requested.resolve()
      await attempt.release.promise
    }
    const response = index > 0 && repeat ? repeat : checkInRecord('present', scannedAt, sessionId)
    if (response.savedAttendance !== undefined) saved[0] = response.savedAttendance
    await fulfillCheckIn(route, response)
  })
  return { requests, held }
}

async function signOutStudent(page: Page): Promise<void> {
  await page.getByLabel('Cuenta', { exact: true }).click()
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
}

test.beforeEach(async ({ context }) => {
  await mockWebSession(context)
  await mockStudentAttendances(context, [])
  await context.route('**/api/students/me/next-scheduled-session?*', (route) =>
    route.fulfill({ json: { session: null } })
  )
})

test('a missing retry receipt asks for a fresh code and keeps the original attempt', async ({
  page,
  context
}) => {
  const saved: StudentAttendance[] = []
  await mockStudentAttendances(context, saved)
  await page.goto('/')
  await signIn(page, studentEmail)
  await expect(page).toHaveURL(/\/student\/dashboard/)
  const attempts: string[] = []
  await mockMissingReceipt(page)
  await page.route('**/api/check-ins', async (route) => {
    const body = route.request().postDataJSON() as { attempt_id: string }
    attempts.push(body.attempt_id)
    if (attempts.length === 1) return route.abort('failed')
    const response = checkInRecord('present', new Date())
    saved.push(response.savedAttendance!)
    await fulfillCheckIn(route, response)
  })
  await page.goto('/student/check-in?code=ATEMPO-CLASE-1109-123456')
  await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: 'Estamos comprobando tu fichaje' })
  ).toBeVisible()
  expect(attempts).toHaveLength(1)
  await page.getByRole('link', { name: 'Escribir el código' }).click()
  await page.getByLabel('Código de la clase').fill('123456')
  await page.getByRole('button', { name: 'Registrar', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Disfruta la clase' })).toBeVisible()
  expect(attempts).toHaveLength(2)
  expect(attempts[1]).not.toBe(attempts[0])
  const pending = await page.evaluate(
    (key) => JSON.parse(sessionStorage.getItem(key) ?? '[]'),
    storageKeys.submittedCheckIn
  )
  expect(pending).toEqual(
    expect.arrayContaining([expect.objectContaining({ attemptId: attempts[0], submittedBy: studentEmail })])
  )
})

test('manual scanner checks an existing receipt before asking for a fresh code', async ({
  page,
  context
}) => {
  const saved: StudentAttendance[] = []
  await mockStudentAttendances(context, saved)
  await page.goto('/')
  await signIn(page, studentEmail)
  await expect(page).toHaveURL(/\/student\/dashboard/)
  const attempts: string[] = []
  await mockMissingReceipt(page)
  await page.route('**/api/check-ins', async (route) => {
    const body = route.request().postDataJSON() as { attempt_id: string }
    attempts.push(body.attempt_id)
    if (attempts.length === 1) return route.abort('failed')
    const response = checkInRecord('present', new Date())
    saved.push(response.savedAttendance!)
    await fulfillCheckIn(route, response)
  })
  await page.goto('/student/scan?escribir=true')
  const code = page.getByLabel('Código de la clase')
  const register = page.getByRole('button', { name: 'Registrar', exact: true })
  await code.fill('123456')
  await register.click()
  await expect(page.getByText('No hay conexión con aTempo. Prueba otra vez en un momento.')).toBeVisible()
  await register.click()
  await expect(page.getByText(/Seguimos comprobando tu fichaje anterior/)).toBeVisible()
  expect(attempts).toHaveLength(1)
  await expect(code).toHaveValue('')
  await code.fill('123456')
  await register.click()
  await expect(page.getByRole('heading', { name: 'Disfruta la clase' })).toBeVisible()
  expect(attempts).toHaveLength(2)
  expect(attempts[1]).not.toBe(attempts[0])
  const pending = await page.evaluate(
    (key) => JSON.parse(sessionStorage.getItem(key) ?? '[]'),
    storageKeys.submittedCheckIn
  )
  expect(pending).toEqual(
    expect.arrayContaining([expect.objectContaining({ attemptId: attempts[0], submittedBy: studentEmail })])
  )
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

test('ordinary session restoration retries a 503 without showing the previous private view', async ({
  context,
  page
}) => {
  await page.goto('/admin')
  await signIn(page, 'profesor@atempo.test')
  await page.getByRole('link', { name: 'Cursos', exact: true }).click()
  const course = page.getByRole('link', { name: 'AI Engineering', exact: true })
  await expect(course).toBeVisible()

  const state = mockSessions.get(context)!
  state.directoryUnavailable = true
  const failed = page.waitForResponse('**/api/auth/me')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  expect((await failed).status()).toBe(503)
  await expect(page.getByRole('alert')).toHaveText('No se pudo comprobar la sesión.')
  await expect(course).toHaveCount(0)
  await expect(page.getByLabel('Correo', { exact: true })).toHaveCount(0)

  state.directoryUnavailable = false
  await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
  await expect(course).toBeVisible()
  await expect(page).toHaveURL(/\/admin\/courses$/)
  expect(state.logoutRequests).toBe(0)
})

const sessionReadFailures = {
  'a network failure': (route: Route) => route.abort('failed'),
  'HTTP 503': (route: Route) => route.fulfill(checkInError(503, 'SERVICE_UNAVAILABLE')),
  'unreadable JSON': (route: Route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'unreadable' })
}

test('keeps the active administration form during a renewal outage on focus', async ({
  baseURL,
  context,
  page
}) => {
  await page.goto('/admin')
  await signIn(page, 'profesor@atempo.test')
  await page.getByRole('link', { name: 'Cursos', exact: true }).click()
  await page.getByRole('link', { name: 'AI Engineering', exact: true }).click()
  await page.getByRole('button', { name: 'Editar curso', exact: true }).click()
  const name = page.getByLabel('Nombre del curso', { exact: true })
  await name.fill('Curso editado tras la renovación')

  await context.clearCookies({ name: 'atempo_access' })
  await context.addCookies([
    { url: baseURL!, name: 'atempo_refresh', value: 'test-refresh', httpOnly: true }
  ])
  await page.route('**/api/auth/refresh', sessionReadFailures['HTTP 503'])
  const unableToRenew = page.waitForResponse('**/api/auth/refresh')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  expect((await unableToRenew).status()).toBe(503)

  await context.addCookies([
    { url: baseURL!, name: 'atempo_access', value: 'test-access', httpOnly: true }
  ])
  await expect(name).toHaveValue('Curso editado tras la renovación')
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Curso editado tras la renovación'
  )
})

for (const [failure, respond] of Object.entries(sessionReadFailures)) {
  test(`initial session verification retries after ${failure}`, async ({ page }) => {
    await page.goto('/')
    await signIn(page, studentEmail)
    await page.getByRole('link', { name: 'Resumen', exact: true }).click()
    const history = page.getByRole('heading', { name: 'Tu asistencia', exact: true })
    await expect(history).toBeVisible()

    await page.route('**/api/auth/me', respond)
    await page.reload()
    await expect(page.getByRole('alert')).toHaveText('No se pudo comprobar la sesión.')
    await expect(history).toHaveCount(0)
    await expect(page.getByLabel('Correo', { exact: true })).toHaveCount(0)

    await page.unroute('**/api/auth/me', respond)
    await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
    await expect(history).toBeVisible()
    await expect(page).toHaveURL(/\/student\/history$/)
  })
}

for (const failure of ['a network failure', 'HTTP 503'] as const) {
  test(`session renewal retries after ${failure}`, async ({ baseURL, context, page }) => {
    await page.goto('/')
    await signIn(page, studentEmail)
    await expect(page).toHaveURL(/\/student\/dashboard$/)
    await context.clearCookies({ name: 'atempo_access' })
    await context.addCookies([
      { url: baseURL!, name: 'atempo_refresh', value: 'test-refresh', httpOnly: true }
    ])

    const respond = sessionReadFailures[failure]
    await page.route('**/api/auth/refresh', respond)
    await page.reload()
    await expect(page.getByRole('alert')).toHaveText('No se pudo comprobar la sesión.')
    await expect(page.getByRole('heading', { level: 1 }).filter({ hasText: 'Ada' })).toHaveCount(0)
    await expect(page.getByLabel('Correo', { exact: true })).toHaveCount(0)

    await page.unroute('**/api/auth/refresh', respond)
    await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada')
    await expect(await context.cookies(baseURL!)).toContainEqual(
      expect.objectContaining({ name: 'atempo_access', value: 'test-access', httpOnly: true })
    )
  })
}

test('the administration identity check distinguishes a renewal outage from confirmed expiry', async ({
  page
}) => {
  await page.goto('/admin/courses')
  await expect(page.getByLabel('Correo', { exact: true })).toBeVisible()
  await page.route('**/api/auth/me', (route) => route.fulfill(checkInError(401, 'INVALID_TOKEN')))
  const unavailable = sessionReadFailures['HTTP 503']
  await page.route('**/api/auth/refresh', unavailable)
  await signIn(page, 'profesor@atempo.test')

  await expect(page.getByRole('status')).toHaveText(
    'No se ha podido conectar con aTempo. Prueba otra vez.'
  )
  await expect(page.getByLabel('Correo', { exact: true })).toHaveCount(0)

  await page.unroute('**/api/auth/refresh', unavailable)
  await page.route('**/api/auth/refresh', (route) =>
    route.fulfill(checkInError(401, 'INVALID_REFRESH_TOKEN'))
  )
  await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
  await expect(page.getByLabel('Correo', { exact: true })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Administración' })).toHaveCount(0)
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

test('recovers the planned QR receipt for the exact session after login', async ({
  page,
  context
}) => {
  const date = '2026-11-25'
  const sessionId = 'c0d40442-9ef8-4d6b-9a9e-4e31a3208a02'
  const otherSessionId = '37823d06-fa3c-4c19-9531-05a056233289'
  const timestamp = '2026-11-24T23:08:00Z'
  const attendance = { sessionId, date, checkedInAt: timestamp, status: 'late' } as const
  const attendances: StudentAttendance[] = [
    { sessionId: otherSessionId, date, checkedInAt: '2026-11-25T09:00:00Z', status: 'present' }
  ]
  await mockStudentAttendances(context, attendances)
  let submittedAttempt: string | null = null
  let receipts = 0
  await page.route('**/api/check-ins', async (route) => {
    const body = route.request().postDataJSON() as { attempt_id: string }
    expect(body).toEqual({
      code: '065432',
      session_id: sessionId,
      method: 'qr',
      expected_email: studentEmail,
      attempt_id: attemptId
    })
    expect(submittedAttempt).toBeNull()
    submittedAttempt = body.attempt_id
    attendances.push(attendance)
    await route.abort()
  })
  await page.route('**/api/check-ins/receipt', async (route) => {
    expect(submittedAttempt).not.toBeNull()
    expect(route.request().postDataJSON()).toEqual({
      session_id: sessionId,
      expected_email: studentEmail,
      attempt_id: submittedAttempt
    })
    receipts += 1
    await fulfillCheckIn(route, {
      status: 200,
      savedAttendance: attendance,
      json: { status: 'late', checkedInAt: timestamp, updatedAt: timestamp }
    })
  })
  await page.route('**/api/students/me/next-scheduled-session?*', async (route) => {
    expect(new URL(route.request().url()).searchParams.get('time_zone')).toBe('Europe/Madrid')
    await route.fulfill({
      json: {
        session: {
          session_id: otherSessionId,
          date,
          starts_at: '14:00',
          course_name: 'Modelado de datos'
        },
        open_sessions: [
          { session_id: sessionId, date, starts_at: '00:00', course_name: 'Diseño de sistemas' }
        ]
      }
    })
  })

  await page.goto(`/student/check-in?code=065432&session_id=${sessionId}`)
  await expect(page.getByText('Entra para registrar tu asistencia.')).toBeVisible()
  expect(submittedAttempt).toBeNull()
  await signIn(page, studentEmail)
  await expect(page).toHaveURL(new RegExp(`/student/registered\\?session_id=${sessionId}$`))
  const confirmation = page.getByRole('heading', { name: 'Disfruta la clase' })
  await expect(confirmation).toBeVisible()
  await expect(page.getByText('00:08', { exact: true })).toBeVisible()
  await expect(page.getByText('Tarde', { exact: true })).toBeVisible()
  await expect(page.getByText(/25 nov/i)).toBeVisible()
  expect(receipts).toBe(1)

  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      json: {
        ...studentSession,
        person: { first_name: 'Inés', last_name: 'Vidal', invitation_status: 'active' }
      }
    })
  )
  await page.reload()
  await expect(confirmation).toBeVisible()
  await expect(page.getByText('00:08', { exact: true })).toBeVisible()
  await expect(page.getByText('10:00', { exact: true })).toHaveCount(0)
  expect(receipts).toBe(1)

  await page.getByRole('link', { name: 'Volver al inicio' }).click()
  await expect(page.getByRole('heading', { level: 1, name: /Inés/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Próxima clase' })).toBeVisible()
  await expect(page.getByText('Modelado de datos', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Listas abiertas' })).toBeVisible()
  const openClass = page.getByRole('listitem').filter({ hasText: 'Diseño de sistemas' })
  await expect(openClass.getByText('Tarde', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Registrar asistencia' })).toBeVisible()
})

test('distinguishes a schedule failure from an empty planned student dashboard', async ({
  page
}) => {
  let available = false
  await page.route('**/api/students/me/next-scheduled-session?*', (route) =>
    available
      ? route.fulfill({ json: { session: null, open_sessions: [] } })
      : route.fulfill(checkInError(503, 'SERVICE_UNAVAILABLE'))
  )

  await page.goto('/')
  await signIn(page, studentEmail)
  await expect(page.getByText('No hemos podido cargar tus clases.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Registrar asistencia' })).toHaveCount(0)

  available = true
  await page.getByRole('button', { name: 'Reintentar' }).click()
  await expect(page.getByText('No tienes próximas clases programadas.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Registrar asistencia' })).toHaveCount(0)
})

test.describe('class QR check-in through the router', () => {
  const scannedAt = new Date('2026-11-25T09:04:00+01:00')
  const qrCode = 'ATEMPO-CLASE-1109-123456'
  const qr = `/student/check-in?code=${qrCode}`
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
    await openAppRetryingOnce(page, '/')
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

  test('a new QR tab registers with its cookie while the directory is unavailable', async ({
    context,
    page
  }) => {
    const state = mockSessions.get(context)!
    state.directoryUnavailable = true
    expect(await page.evaluate(async () => (await fetch('/api/auth/me')).status)).toBe(503)
    const first = checkInRecord('present', scannedAt)
    const answers = [first, { ...first, status: 200 }]
    const received = await mockCheckIns(context, () => answers.shift()!)
    const qrTab = await context.newPage()
    await qrTab.clock.setFixedTime(scannedAt)
    const contextRead = qrTab.waitForResponse('**/api/auth/check-in-session')
    await qrTab.goto(qr)
    const verified = await contextRead
    expect(verified.request().method()).toBe('POST')
    expect(await verified.json()).toEqual(studentSession)
    await expect(qrTab.getByRole('heading', { level: 1, name: 'Disfruta la clase' })).toBeVisible()
    await expect(qrTab.getByText('08:04', { exact: true })).toBeVisible()

    const repeated = qrTab.waitForResponse('**/api/check-ins')
    await qrTab.goto(qr)
    expect((await repeated).status()).toBe(200)
    await expect(
      qrTab.getByText('Ya estás dentro desde las 08:04. Disfruta la clase.')
    ).toBeVisible()
    expect(received).toEqual(['123456', '123456'])
    state.directoryUnavailable = false
    await expectHistoryMark(qrTab, '08:04')
  })

  test('a restored QR page registers while the directory is unavailable', async ({
    context,
    page
  }) => {
    const state = mockSessions.get(context)!
    const { requests, held } = await delayCheckIns(page, 1, scannedAt)
    const pending = held[0]
    const releaseVerification = Promise.withResolvers<void>()
    let receiptReads = 0
    await page.route('**/api/check-ins/receipt', (route) => {
      receiptReads += 1
      return fulfillCheckIn(route, { ...checkInRecord('present', scannedAt), status: 200 })
    })

    try {
      await page.goto(qr)
      await pending.requested.promise
      await expect(page).toHaveURL(new URL(qr, page.url()).href)
      state.directoryUnavailable = true
      await page.route('**/api/auth/check-in-session', async (route) => {
        await releaseVerification.promise
        await route.fallback()
      })
      const sessionPath = /\/api\/auth\/(me|check-in-session)$/
      const firstSessionRead = page.waitForRequest(sessionPath)
      // Simula la restauración del documento mientras sigue abierta la ruta del QR.
      await page.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
        window.dispatchEvent(new Event('focus'))
      })
      expect(new URL((await firstSessionRead).url()).pathname).toBe('/api/auth/check-in-session')
      const status = page.getByRole('status')
      await expect(status.getByRole('img', { name: 'Comprobando sesión' })).toBeVisible()
      const accessibleStatus = await status.ariaSnapshot()
      expect(accessibleStatus.match(/Comprobando sesión/g)).toHaveLength(1)
      await expect(page).toHaveURL(new URL(qr, page.url()).href)
      expect(receiptReads).toBe(0)
      const sessionRead = page.waitForResponse(sessionPath)
      releaseVerification.resolve()
      const verified = await sessionRead
      expect([new URL(verified.url()).pathname, verified.status()]).toEqual([
        '/api/auth/check-in-session',
        200
      ])
      expect(verified.request().method()).toBe('POST')
      pending.release.resolve()

      await expect(page).toHaveURL(/\/student\/registered$/)
      await expect(page.getByRole('heading', { name: 'Disfruta la clase' })).toBeVisible()
      await expect(page.getByText('08:04', { exact: true })).toBeVisible()
      expect(requests).toHaveLength(1)
    } finally {
      releaseVerification.resolve()
      pending.release.resolve()
    }
  })

  test('a QR tab restores an expired access cookie after INVALID_TOKEN', async ({ context }) => {
    const received = await mockCheckIns(context, () => checkInRecord('present', scannedAt))
    const qrTab = await context.newPage()
    await qrTab.clock.setFixedTime(scannedAt)
    const authResults: [string, number][] = []
    qrTab.on('response', (response) => {
      const path = new URL(response.url()).pathname
      if (path === '/api/auth/check-in-session' || path === '/api/auth/refresh') {
        authResults.push([path.split('/').at(-1)!, response.status()])
      }
    })
    const cookies = await context.cookies()
    const access = cookies.find(({ name }) => name === 'atempo_access')!
    await context.addCookies([
      { ...access, value: 'expired-access' },
      { ...access, name: 'atempo_refresh', value: 'test-refresh' }
    ])
    await qrTab.goto(qr)
    await expect(qrTab.getByRole('heading', { level: 1, name: 'Disfruta la clase' })).toBeVisible()
    expect(authResults).toEqual([
      ['check-in-session', 401],
      ['check-in-session', 401],
      ['refresh', 200],
      ['check-in-session', 200]
    ])
    expect(received).toEqual(['123456'])
    expect(mockSessions.get(context)!.logoutRequests).toBe(0)
  })

  test('an expired refresh token preserves the QR for sign-in and check-in', async ({
    context
  }) => {
    const received = await mockCheckIns(context, () => checkInRecord('present', scannedAt))
    const qrTab = await context.newPage()
    await qrTab.clock.setFixedTime(scannedAt)
    const access = (await context.cookies()).find(({ name }) => name === 'atempo_access')!
    await context.addCookies([
      { ...access, value: 'expired-access' },
      { ...access, name: 'atempo_refresh', value: 'expired-refresh' }
    ])
    await qrTab.route('**/api/auth/refresh', async (route) => {
      expect(route.request().method()).toBe('POST')
      expect(await route.request().headerValue('cookie')).toContain(
        'atempo_refresh=expired-refresh'
      )
      await route.fulfill({
        ...checkInError(401, 'INVALID_REFRESH_TOKEN'),
        headers: {
          'set-cookie': [
            'atempo_access=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
            'atempo_refresh=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'
          ].join('\n')
        }
      })
    })

    const rejected = qrTab.waitForResponse('**/api/auth/refresh')
    await qrTab.goto(qr)
    const response = await rejected
    expect(response.status()).toBe(401)
    expect(await response.json()).toMatchObject({ code: 'INVALID_REFRESH_TOKEN' })
    await expect(qrTab.getByText('Entra para registrar tu asistencia.')).toBeVisible()
    expect(await context.cookies(qrTab.url())).toEqual([])
    expect(received).toEqual([])

    await signIn(qrTab, studentEmail)
    await expect(qrTab.getByRole('heading', { level: 1, name: 'Disfruta la clase' })).toBeVisible()
    expect(received).toEqual(['123456'])
  })

  test('a 503 during QR restoration reports an outage and keeps the existing login', async ({
    context,
    page
  }) => {
    const state = mockSessions.get(context)!
    state.checkInSessionUnavailable = true
    const received = await mockCheckIns(context, () => checkInRecord('present', scannedAt))
    const qrTab = await context.newPage()
    await qrTab.goto(qr)
    await expect(
      qrTab.getByRole('heading', { level: 1, name: 'No se ha podido registrar' })
    ).toBeVisible()
    expect(received).toEqual([])
    expect(state.logoutRequests).toBe(0)
    await page.reload()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada')
  })

  for (const [currentProfile, status, code] of [
    ['student', 409, 'CHECK_IN_SESSION_CHANGED'],
    ['admin', 403, 'CHECK_IN_STUDENT_REQUIRED']
  ] as const) {
    test(`a changed account with profile ${currentProfile} rejects the check-in with ${status}`, async ({
      context
    }) => {
      const state = mockSessions.get(context)!
      const qrTab = await context.newPage()
      // Si la cookie actual es de Ada, simula que la lectura previa verificó otra identidad.
      const verifiedEmail = currentProfile === 'student' ? 'otra@clase.test' : studentEmail
      await qrTab.route('**/api/auth/check-in-session', (route) =>
        route.fulfill({ status: 200, json: { ...studentSession, email: verifiedEmail } })
      )
      const received = await mockCheckIns(
        context,
        () => {
          if (currentProfile === 'admin') {
            state.session = { email: 'profesor@atempo.test', profile: 'admin' }
          }
          if (state.session?.profile !== 'student')
            return checkInError(403, 'CHECK_IN_STUDENT_REQUIRED')
          if (state.session.email !== verifiedEmail)
            return checkInError(409, 'CHECK_IN_SESSION_CHANGED')
          return checkInRecord('present', scannedAt)
        },
        verifiedEmail
      )
      const checkIn = qrTab.waitForResponse('**/api/check-ins')
      await qrTab.goto(qr)
      const response = await checkIn
      expect(response.status()).toBe(status)
      expect(await response.json()).toMatchObject({ code })
      await expect(
        qrTab.getByRole('heading', { level: 1, name: 'No se ha podido registrar' })
      ).toBeVisible()
      if (status === 409) {
        await expect(
          qrTab.getByText('La cuenta cambió durante el fichaje.', { exact: false })
        ).toBeVisible()
        expect(
          JSON.parse(
            (await qrTab.evaluate(
              (key) => sessionStorage.getItem(key),
              storageKeys.submittedCheckIn
            ))!
          )
        ).toEqual(expect.arrayContaining([expect.objectContaining({ submittedBy: verifiedEmail })]))
      }
      expect(received).toEqual(['123456'])
      expect(await legacyArrivals(qrTab)).toEqual([])
    })
  }

  test('the scanner rejects a changed account and clears the previous code', async ({
    context,
    page
  }) => {
    const state = mockSessions.get(context)!
    const otherStudent = activeStudentPerson('otra@clase.test', 'Inés', 'Vidal')
    await page.route('**/api/auth/me', (route) =>
      state.session?.email === otherStudent.email
        ? route.fulfill({ json: { ...state.session, person: otherStudent } })
        : route.fallback()
    )
    await page.route('**/api/students/me/attendances', (route) =>
      state.session?.email === otherStudent.email
        ? route.fulfill({ json: [], headers: studentHistoryHeaders(otherStudent.email) })
        : route.fallback()
    )
    const received = await mockCheckIns(context, () => {
      state.session = { email: otherStudent.email, profile: 'student' }
      return checkInError(409, 'CHECK_IN_SESSION_CHANGED')
    })

    await page.goto('/student/scan?escribir=true')
    const field = page.getByRole('textbox', { name: 'Código de la clase' })
    await field.fill('123456')
    await page.getByRole('button', { name: 'Registrar', exact: true }).click()
    await expect(
      page.getByText('La cuenta cambió durante el fichaje.', { exact: false })
    ).toBeVisible()
    await expect(field).toHaveValue('')
    await page.getByRole('link', { name: 'Cerrar', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Inés')
    expect(received).toEqual(['123456'])
  })

  test('a delayed check-in confirmation cannot update history after a login in another tab', async ({
    context,
    page
  }) => {
    const qrTab = await context.newPage()
    await qrTab.clock.setFixedTime(scannedAt)
    const requested = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    await qrTab.route('**/api/check-ins', async (route) => {
      expect(route.request().postDataJSON()).toEqual({
        code: '123456',
        expected_email: studentEmail,
        attempt_id: attemptId
      })
      requested.resolve()
      await release.promise
      await fulfillCheckIn(route, checkInRecord('present', scannedAt))
    })
    const response = qrTab.waitForResponse('**/api/check-ins')
    await qrTab.goto(qr)
    try {
      await requested.promise
      await page.getByLabel('Cuenta', { exact: true }).click()
      await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
      await expect(page).toHaveURL(/\/$/)
      await signIn(page, 'profesor@atempo.test')
      await expect(qrTab.getByRole('navigation', { name: 'Administración' })).toBeVisible()
    } finally {
      release.resolve()
    }
    expect(await (await response).finished()).toBeNull()
    await expect(qrTab).toHaveURL(/\/admin/)
    expect(await legacyArrivals(qrTab)).toEqual([])
  })

  test('a receipt delivered after another account logs in keeps both histories intact', async ({
    context,
    page
  }) => {
    const signInTab = await openSignInTab(context)
    const first = Promise.withResolvers<void>()
    const releaseFirst = Promise.withResolvers<void>()
    const lookup = Promise.withResolvers<void>()
    const releaseReceipt = Promise.withResolvers<void>()
    let submissions = 0
    await page.route('**/api/check-ins', async (route) => {
      if (++submissions === 1) {
        first.resolve()
        await releaseFirst.promise
        return fulfillCheckIn(route, checkInRecord('present', scannedAt))
      }
      await route.fulfill(checkInError(400, 'CHECK_IN_CODE_EXPIRED'))
    })
    await page.route('**/api/check-ins/receipt', async (route) => {
      lookup.resolve()
      await releaseReceipt.promise
      await route.fulfill({
        json: {
          status: 'present',
          checkedInAt: scannedAt.toISOString(),
          updatedAt: scannedAt.toISOString()
        }
      })
    })
    try {
      await page.goto(qr)
      await first.promise
      await signIn(signInTab, studentEmail)
      await lookup.promise
      const nextLogin = await openSignInTab(context)
      await signIn(nextLogin, 'profesor@atempo.test')
      await expect(page).toHaveURL(/\/admin/)
      const accounts = (): Promise<string | null> =>
        page.evaluate((key) => localStorage.getItem(key), storageKeys.accounts)
      const before = await accounts()
      const receipt = page.waitForResponse('**/api/check-ins/receipt')
      const original = page.waitForResponse('**/api/check-ins')
      releaseReceipt.resolve()
      releaseFirst.resolve()
      await Promise.all([(await receipt).finished(), (await original).finished()])
      await expect(page).toHaveURL(/\/admin/)
      expect(await accounts()).toBe(before)
      expect(await legacyArrivals(page)).toEqual([])
    } finally {
      releaseFirst.resolve()
      releaseReceipt.resolve()
    }
  })

  test('closing the scanner keeps a confirmed arrival for the same student without navigating', async ({
    page,
    baseURL
  }) => {
    const sessionId = 'c33036e8-de50-4439-a408-8638f0bd39f9'
    const date = '2026-11-25'
    const course = 'Diseño de sistemas'
    await page.route('**/api/students/me/next-scheduled-session?*', (route) =>
      route.fulfill({
        json: {
          session: null,
          open_sessions: [{ session_id: sessionId, date, starts_at: '09:00', course_name: course }]
        }
      })
    )
    const qrUrl = new URL(`/student/check-in?code=123456&session_id=${sessionId}`, baseURL!)
    await readCodeOnceWithCamera(page, qrUrl.href)
    const {
      requests,
      held: [attempt]
    } = await delayCheckIns(page, 1, scannedAt, undefined, sessionId)
    const original = page.waitForResponse('**/api/check-ins')
    try {
      await page.goto('/student/scan')
      await expect(page.getByRole('heading', { name: 'Escanea el QR' })).toBeVisible()
      await attempt.requested.promise
      await page.getByRole('link', { name: 'Cerrar', exact: true }).click()
      await expect(page).toHaveURL(/\/student\/dashboard$/)
      expect(await legacyArrivals(page)).toEqual([])
    } finally {
      attempt.release.resolve()
    }

    expect((await original).status()).toBe(201)
    const openClass = page.getByRole('listitem').filter({ hasText: course })
    await expect(openClass.getByText('Presente', { exact: true })).toBeVisible()
    expect(await legacyArrivals(page)).toEqual([])
    await expect(page).toHaveURL(/\/student\/dashboard$/)
    await page.getByRole('link', { name: 'Resumen', exact: true }).click()
    await expect(page.getByRole('cell', { name: '09:04', exact: true })).toBeVisible()
    expect(requests).toEqual([
      {
        code: '123456',
        session_id: sessionId,
        method: 'qr',
        expected_email: studentEmail,
        attempt_id: attemptId
      }
    ])
  })

  test('recovers a lost scanner response after closing and reloading without navigating', async ({
    page,
    context,
    baseURL
  }) => {
    const sessionId = 'c33036e8-de50-4439-a408-8638f0bd39f9'
    const recorded = checkInRecord('present', scannedAt, sessionId)
    const saved: StudentAttendance[] = []
    await mockStudentAttendances(context, saved)
    const requested = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    let receiptAvailable = false
    let receiptReads = 0
    await page.route('**/api/check-ins/receipt', async (route) => {
      receiptReads++
      if (!receiptAvailable) return route.fulfill(checkInError(503, 'SERVICE_UNAVAILABLE'))
      return fulfillCheckIn(route, { ...recorded, status: 200 })
    })
    await page.route('**/api/check-ins', async (route) => {
      requested.resolve()
      await release.promise
      saved.push(recorded.savedAttendance!)
      await route.abort()
    })
    const qrUrl = new URL(`/student/check-in?code=123456&session_id=${sessionId}`, baseURL!)
    await readCodeOnceWithCamera(page, qrUrl.href)
    try {
      await page.goto('/student/scan')
      await requested.promise
      await page.getByRole('link', { name: 'Cerrar', exact: true }).click()
      await expect(page).toHaveURL(/\/student\/dashboard$/)
      release.resolve()
      await expect.poll(() => receiptReads).toBeGreaterThan(0)
      await expect
        .poll(() =>
          page.evaluate((key) => sessionStorage.getItem(key), storageKeys.submittedCheckIn)
        )
        .not.toBeNull()
      receiptAvailable = true
      await page.reload()
      await expect(page).toHaveURL(/\/student\/dashboard$/)
      await expect
        .poll(() =>
          page.evaluate((key) => sessionStorage.getItem(key), storageKeys.submittedCheckIn)
        )
        .toBeNull()
      await page.getByRole('link', { name: 'Resumen', exact: true }).click()
      await expect(page.getByRole('cell', { name: '09:04', exact: true })).toBeVisible()
    } finally {
      release.resolve()
    }
  })

  test('a background receipt cannot update a different account after login changes', async ({
    page,
    context
  }) => {
    const sessionId = 'c33036e8-de50-4439-a408-8638f0bd39f9'
    const received = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    let lookups = 0
    await page.route('**/api/check-ins/receipt', async (route) => {
      lookups++
      expect(route.request().postDataJSON()).toMatchObject({
        expected_email: studentEmail,
        session_id: sessionId
      })
      received.resolve()
      await release.promise
      await fulfillCheckIn(route, {
        ...checkInRecord('present', scannedAt, sessionId),
        status: 200
      })
    })
    await page.evaluate(
      ({ key, email, id, timestamp }) => {
        sessionStorage.setItem(
          key,
          JSON.stringify([
            {
              code: '123456',
              sessionId: id,
              scannedAt: timestamp,
              attemptId: '4c81e1a3-8c8f-427c-83ca-f0b7f1802d1f',
              submittedBy: email,
              scannerMode: 'scan'
            }
          ])
        )
      },
      {
        key: storageKeys.submittedCheckIn,
        email: studentEmail,
        id: sessionId,
        timestamp: scannedAt.getTime()
      }
    )
    try {
      await page.reload()
      await received.promise
      const login = await openSignInTab(context)
      await signIn(login, 'profesor@atempo.test')
      await expect(page).toHaveURL(/\/admin/)
      release.resolve()
      const saved = await page.evaluate(
        (key) => sessionStorage.getItem(key),
        storageKeys.submittedCheckIn
      )
      expect(JSON.parse(saved!)).toEqual(
        expect.arrayContaining([expect.objectContaining({ submittedBy: studentEmail })])
      )
      expect(await legacyArrivals(page)).toEqual([])
      await expect(page).toHaveURL(/\/admin/)
      expect(lookups).toBe(1)
      const returnLogin = await openSignInTab(context)
      await signIn(returnLogin, studentEmail)
      await expect(page).toHaveURL(/\/student\/dashboard/)
      await expect.poll(() => lookups).toBe(2)
      await expect
        .poll(() =>
          page.evaluate((key) => sessionStorage.getItem(key), storageKeys.submittedCheckIn)
        )
        .toBeNull()
      await expect(page).toHaveURL(/\/student\/dashboard/)
    } finally {
      release.resolve()
    }
  })

  test('recovers multiple submitted attempts only for the signed-in student', async ({ page }) => {
    const sessions = [
      'c33036e8-de50-4439-a408-8638f0bd39f9',
      'c33036e8-de50-4439-a408-8638f0bd39f8'
    ]
    const lookups: { expected_email: string; session_id: string }[] = []
    await page.route('**/api/check-ins/receipt', async (route) => {
      const body = route.request().postDataJSON() as { expected_email: string; session_id: string }
      lookups.push(body)
      await fulfillCheckIn(route, {
        ...checkInRecord('present', scannedAt, body.session_id),
        status: 200
      })
    })
    await page.evaluate(
      ({ key, email, sessions, timestamp }) => {
        const items = sessions.map((sessionId, index) => ({
          code: '123456',
          sessionId,
          scannedAt: timestamp,
          attemptId: `attempt-${index}`,
          submittedBy: email,
          scannerMode: 'scan'
        }))
        items.push({ ...items[0], attemptId: 'other', submittedBy: 'other@example.test' })
        sessionStorage.setItem(key, JSON.stringify(items))
      },
      {
        key: storageKeys.submittedCheckIn,
        email: studentEmail,
        sessions,
        timestamp: scannedAt.getTime()
      }
    )
    await page.reload()
    await expect.poll(() => lookups.length).toBe(2)
    expect(lookups.map(({ expected_email }) => expected_email)).toEqual([
      studentEmail,
      studentEmail
    ])
    expect(lookups.map(({ session_id }) => session_id).sort()).toEqual([...sessions].sort())
    await expect
      .poll(async () => {
        const raw = await page.evaluate(
          (key) => sessionStorage.getItem(key),
          storageKeys.submittedCheckIn
        )
        return raw ? JSON.parse(raw).map((item: { submittedBy: string }) => item.submittedBy) : []
      })
      .toEqual(['other@example.test'])
    await expect(page).toHaveURL(/\/student\/dashboard$/)
  })

  test('preserves a legacy login-pending receipt across another account login', async ({
    page,
    context
  }) => {
    const sessionId = 'c33036e8-de50-4439-a408-8638f0bd39f9'
    const savedAttempt = 'ec7a3c22-fe8b-4279-a788-872125835ff4'
    let lookups = 0
    await page.route('**/api/check-ins/receipt', async (route) => {
      lookups++
      expect(route.request().postDataJSON()).toMatchObject({
        expected_email: studentEmail,
        attempt_id: savedAttempt
      })
      await fulfillCheckIn(route, {
        ...checkInRecord('present', scannedAt, sessionId),
        status: 200
      })
    })
    await signOutStudent(page)
    await page.evaluate(
      ({ key, email, id, attempt, timestamp }) =>
        localStorage.setItem(
          key,
          JSON.stringify({
            code: '123456',
            sessionId: id,
            scannedAt: timestamp,
            attemptId: attempt,
            submittedBy: email
          })
        ),
      {
        key: storageKeys.pendingCheckIn,
        email: studentEmail,
        id: sessionId,
        attempt: savedAttempt,
        timestamp: scannedAt.getTime()
      }
    )
    await page.reload()
    await signIn(page, 'profesor@atempo.test')
    await expect(page).toHaveURL(/\/admin/)
    expect(lookups).toBe(0)
    expect(
      await page.evaluate((key) => localStorage.getItem(key), storageKeys.pendingCheckIn)
    ).toBeNull()
    const saved = await page.evaluate(
      (key) => sessionStorage.getItem(key),
      storageKeys.submittedCheckIn
    )
    expect(JSON.parse(saved!)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ submittedBy: studentEmail, attemptId: savedAttempt })
      ])
    )
    const login = await openSignInTab(context)
    await signIn(login, studentEmail)
    await expect(page).toHaveURL(/\/student\/dashboard/)
    await expect.poll(() => lookups).toBe(1)
    await expect
      .poll(() => page.evaluate((key) => sessionStorage.getItem(key), storageKeys.submittedCheckIn))
      .toBeNull()
    await expect(page).toHaveURL(/\/student\/dashboard/)
  })

  for (const scenario of [
    'was committed before server expiry',
    'never arrived before server expiry',
    'was corrected while the QR was still valid'
  ] as const) {
    test(`resumes a QR when the first request ${scenario}`, async ({
      page,
      context,
      request,
      baseURL,
      withCheckInRouter
    }) => {
      test.setTimeout(120_000)
      const signInTab = await openSignInTab(context)
      const teacher = { Authorization: 'Bearer teacher' }
      const reachedRouter = scenario !== 'never arrived before server expiry'
      const corrected = scenario === 'was corrected while the QR was still valid'
      await withCheckInRouter(request, baseURL!, async (router) => {
        const session = `${router}/sessions/session-2026-11-25`
        await context.route('**/api/students/me/attendances', async (route) => {
          const response = await route.fetch({ url: `${router}/students/me/attendances` })
          await route.fulfill({ response })
        })
        expect((await request.post(`${session}/open`, { headers: teacher })).status()).toBe(200)
        const code = await (
          await request.get(`${session}/check-in-code`, { headers: teacher })
        ).json()
        const roster = async (): Promise<
          { studentId: string; status: string; checkedInAt: string | null }[]
        > => (await request.get(`${session}/attendances`, { headers: teacher })).json()
        const before = await roster()
        const firstHandled = Promise.withResolvers<void>()
        const release = Promise.withResolvers<void>()
        const calls: { path: string; body: { attempt_id: string } }[] = []
        await page.route(/\/api\/check-ins(?:\/receipt)?$/, async (route) => {
          const path = new URL(route.request().url()).pathname.slice('/api'.length)
          calls.push({ path, body: route.request().postDataJSON() })
          const first = calls.length === 1
          if (first && !reachedRouter) {
            firstHandled.resolve()
            await release.promise
            return route.abort('failed')
          }
          const response = await route.fetch({ url: router + path })
          if (first) {
            expect(response.status()).toBe(201)
            firstHandled.resolve()
            await release.promise
          }
          await route.fulfill({ response })
        })
        try {
          await openAppRetryingOnce(page, `/student/check-in?code=ATEMPO-CLASE-1109-${code.code}`)
          await withTimeLimit(
            firstHandled.promise,
            reachedRouter
              ? 'El router no confirmó el primer fichaje'
              : 'La página no envió el primer fichaje'
          )
          const committed = await roster()
          if (reachedRouter) {
            expect(committed.filter((row: { status: string }) => row.status !== 'pending')).toEqual(
              [
                expect.objectContaining({
                  studentId: 'student-ada-lopez',
                  checkedInAt: scannedAt.toISOString(),
                  status: 'present'
                })
              ]
            )
          } else {
            expect(committed).toEqual(before)
          }
          expect(await legacyArrivals(page)).toEqual([])
          if (corrected) {
            const correction = await request.put(`${session}/attendances/student-ada-lopez`, {
              headers: teacher,
              data: { status: 'absent', reason: 'Corrección de prueba' }
            })
            expect(correction.status()).toBe(200)
            expect(await correction.json()).toMatchObject({
              status: 'absent',
              reason: 'Corrección de prueba',
              updatedBy: 'teacher-ventura-rodriguez'
            })
            expect(await roster()).toContainEqual(await correction.json())
            const currentCode = await request.get(`${session}/check-in-code`, { headers: teacher })
            expect(currentCode.status()).toBe(200)
            expect((await currentCode.json()).code).toBe(code.code)
          } else {
            expect((await request.post(`${router}/test/expire-qr`)).status()).toBe(204)
          }
          const teacherList = await roster()
          const receipt = page.waitForResponse('**/api/check-ins/receipt')
          await signIn(signInTab, studentEmail)
          const lookup = await withTimeLimit(
            receipt,
            'No llegó la respuesta de la consulta del recibo'
          )
          expect(lookup.status()).toBe(reachedRouter ? 200 : 404)
          if (reachedRouter) {
            expect(await lookup.json()).toEqual({
              status: 'present',
              checkedInAt: scannedAt.toISOString(),
              updatedAt: scannedAt.toISOString()
            })
          }
          const expectCurrentAttendance = async (): Promise<void> => {
            if (corrected) {
              await expect(page).toHaveURL(/\/student\/dashboard$/)
              await expectHistoryMark(page, '25 nov', 'Ausente')
            } else if (reachedRouter) {
              await expect(page.getByRole('heading', { name: 'Disfruta la clase' })).toBeVisible()
              await expectHistoryMark(page, '08:04')
            } else {
              await expect(
                page.getByRole('heading', { name: 'No se ha podido registrar' })
              ).toBeVisible()
            }
            expect(await legacyArrivals(page)).toEqual([])
          }
          await expectCurrentAttendance()
          const firstFinished: Promise<unknown> = reachedRouter
            ? page.waitForResponse('**/api/check-ins').then((response) => response.finished())
            : page.waitForEvent('requestfailed')
          release.resolve()
          await withTimeLimit(firstFinished, 'El primer fichaje no terminó al liberarlo')
          await expectCurrentAttendance()
          expect(await roster()).toEqual(teacherList)
          const identity = { expected_email: studentEmail, attempt_id: calls[0].body.attempt_id }
          expect(identity.attempt_id).toEqual(attemptId)
          const submit = { path: '/check-ins', body: { ...identity, code: code.code } }
          const lookupCall = { path: '/check-ins/receipt', body: identity }
          expect(calls).toEqual([submit, lookupCall])
        } finally {
          release.resolve()
        }
      })
    })
  }

  test('signing in again recovers the first arrival when the QR retry finds a teacher correction', async ({
    page,
    context
  }) => {
    const signInTab = await openSignInTab(context)
    await page.clock.setFixedTime(scannedAt)

    const originalAttendance = checkInRecord('present', scannedAt).savedAttendance!
    const correction: StudentAttendance = {
      ...originalAttendance,
      status: 'absent',
      checkedInAt: null
    }
    const {
      requests,
      held: [first]
    } = await delayCheckIns(page, 1, scannedAt, {
      status: 200,
      savedAttendance: correction,
      json: {
        studentId: 'student-ada-lopez',
        name: 'Ada López',
        status: 'absent',
        checkedInAt: null,
        updatedAt: scannedAt.toISOString(),
        updatedBy: null,
        reason: null
      }
    })
    const lookups: unknown[] = []
    await page.route('**/api/check-ins/receipt', (route) => {
      lookups.push(route.request().postDataJSON())
      if (lookups.length === 1)
        return route.fulfill(checkInError(404, 'CHECK_IN_RECEIPT_NOT_FOUND'))
      return route.fulfill({
        status: 200,
        headers: classHeaders(originalAttendance),
        json: {
          status: 'present',
          checkedInAt: scannedAt.toISOString(),
          updatedAt: scannedAt.toISOString()
        }
      })
    })
    const checkInRequest = { code: '123456', expected_email: studentEmail, attempt_id: attemptId }
    const previous = page.waitForResponse(
      (response) => response.url().endsWith('/api/check-ins') && response.status() === 201
    )
    try {
      await page.goto(qr)
      await first.requested.promise
      const verified = page.waitForResponse('**/api/auth/check-in-session')
      await signIn(signInTab, studentEmail)
      await expect(signInTab).toHaveURL(/\/student\/dashboard$/)
      expect(await (await verified).json()).toEqual(studentSession)

      await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible()
      expect(requests).toEqual([checkInRequest])
      first.release.resolve()
      expect(await (await previous).finished()).toBeNull()
      await page.getByRole('button', { name: 'Reintentar' }).click()
      await expect(page).toHaveURL(/\/student\/registered$/)
      expect(requests).toEqual([checkInRequest])
      const identity = { expected_email: studentEmail, attempt_id: requests[0].attempt_id }
      expect(lookups).toEqual([identity, identity])
    } finally {
      first.release.resolve()
    }
  })

  for (const mode of ['manual code', 'camera', 'connected camera'] as const) {
    test(`signing in again as the same student resumes the integrated scanner in ${mode} mode`, async ({
      context,
      page,
      baseURL
    }) => {
      const signInTab = await openSignInTab(context)
      const camera = mode !== 'manual code'
      const sessionId =
        mode === 'connected camera' ? 'c33036e8-de50-4439-a408-8638f0bd39f9' : undefined
      const cameraQr = sessionId ? `/student/check-in?code=123456&session_id=${sessionId}` : qr
      if (camera) await readCodeOnceWithCamera(page, new URL(cameraQr, baseURL!).href)
      const scanPath = camera ? '/student/scan' : '/student/scan?escribir=true'
      const scanner = page.getByRole('heading', {
        name: camera ? 'Escanea el QR' : 'Escribe el código'
      })
      const codeField = page.getByRole('textbox', { name: 'Código de la clase' })
      const register = page.getByRole('button', { name: 'Registrar', exact: true })
      const checkingSession = page.getByText('Comprobando sesión', { exact: true })
      const identityRelease = Promise.withResolvers<void>()
      const checkInRequest = {
        code: '123456',
        expected_email: studentEmail,
        attempt_id: attemptId,
        ...(sessionId ? { session_id: sessionId, method: 'qr' } : {})
      }
      const {
        requests,
        held: [first]
      } = await delayCheckIns(
        page,
        1,
        scannedAt,
        {
          ...checkInRecord('present', scannedAt, sessionId),
          status: 200
        },
        sessionId
      )
      let receiptReady = false
      await page.route('**/api/check-ins/receipt', (route) => {
        if (!receiptReady) return route.fulfill(checkInError(404, 'CHECK_IN_RECEIPT_NOT_FOUND'))
        return fulfillCheckIn(route, {
          ...checkInRecord('present', scannedAt, sessionId),
          status: 200
        })
      })
      const previous = page.waitForResponse(
        (response) => response.url().endsWith('/api/check-ins') && response.status() === 201
      )
      const unauthorized: string[] = []
      page.on('response', (response) => {
        if (response.status() === 401) unauthorized.push(response.url())
      })

      try {
        await page.goto(scanPath)
        await expect(scanner).toBeVisible()
        if (!camera) {
          await codeField.fill(checkInRequest.code)
          await register.click()
        }
        await first.requested.promise
        await page.clock.setFixedTime(new Date(scannedAt.getTime() + 4 * 60_000))

        await page.route('**/api/auth/me', async (route) => {
          await identityRelease.promise
          await route.fallback()
        })
        const verified = page.waitForResponse('**/api/auth/me')
        await signIn(signInTab, studentEmail)
        await expect(signInTab).toHaveURL(/\/student\/dashboard$/)
        await expect(checkingSession).toBeVisible()
        await expect(scanner).toHaveCount(0)
        identityRelease.resolve()
        const identity = await verified
        expect(identity.status()).toBe(200)
        expect(await identity.json()).toMatchObject({ email: studentEmail, profile: 'student' })

        await expect(page.getByRole('heading', { name: 'Escribe el código' })).toBeVisible()
        if (!camera) {
          await expect(codeField).toHaveValue(checkInRequest.code)
        }
        await expect(
          page.getByText('No hay conexión con aTempo. Prueba otra vez en un momento.')
        ).toBeVisible()
        expect(requests).toEqual([checkInRequest])
        first.release.resolve()
        const original = await previous
        expect(await original.json()).toMatchObject({ checkedInAt: scannedAt.toISOString() })
        receiptReady = true
        await codeField.fill(checkInRequest.code)
        await register.click()
        await expect(page).toHaveURL(/\/student\/registered(?:\?.*)?$/)
        await expect(
          page.getByRole('heading', { level: 1, name: 'Disfruta la clase' })
        ).toBeVisible()
        expect(requests).toEqual([checkInRequest])
        expect(unauthorized).toEqual([])
      } finally {
        identityRelease.resolve()
        first.release.resolve()
      }
    })
  }

  test('keeps an uncertain scheduled attempt only for the same code and compatible session', async ({
    page
  }) => {
    await page.goto('/student/scan?escribir=true')
    const result = await page.evaluate(
      async ({ key, email }) => {
        const modulePath = '/src/student/checkIn/pendingCheckIn.ts'
        const pending = await import(/* @vite-ignore */ modulePath)
        const firstSession = 'c33036e8-de50-4439-a408-8638f0bd39f9'
        const otherSession = 'a33036e8-de50-4439-a408-8638f0bd39f9'
        const prior = {
          code: '123456',
          sessionId: firstSession,
          scannedAt: Date.now(),
          attemptId: 'ec7a3c22-fe8b-4279-a788-872125835ff4',
          submittedBy: email,
          scannerMode: 'scan'
        }
        const attempt = (
          code: string,
          sessionId?: string
        ): { attemptId: string; sessionId?: string } => {
          sessionStorage.setItem(key, JSON.stringify([prior]))
          return pending.startScannerCheckIn(code, 'code', email, sessionId)
        }
        const withoutSession = attempt('123456')
        const differentSession = attempt('123456', otherSession)
        const differentCode = attempt('654321', firstSession)
        return { prior, withoutSession, differentSession, differentCode }
      },
      { key: storageKeys.submittedCheckIn, email: studentEmail }
    )
    expect(result.withoutSession.attemptId).toBe(result.prior.attemptId)
    expect(result.withoutSession.sessionId).toBe(result.prior.sessionId)
    expect(result.differentSession.attemptId).not.toBe(result.prior.attemptId)
    expect(result.differentCode.attemptId).not.toBe(result.prior.attemptId)
  })

  test('recovers the same scanner attempt completed during a session verification outage', async ({
    context,
    page
  }) => {
    await page.clock.setFixedTime(scannedAt)
    const {
      requests,
      held: [first]
    } = await delayCheckIns(page, 1, scannedAt)
    const attendance = checkInRecord('present', scannedAt).savedAttendance!
    const receiptChecks: unknown[] = []
    await page.route('**/api/check-ins/receipt', (route) => {
      receiptChecks.push(route.request().postDataJSON())
      return route.fulfill({
        status: 200,
        headers: classHeaders(attendance),
        json: {
          status: 'present',
          checkedInAt: attendance.checkedInAt,
          updatedAt: attendance.checkedInAt
        }
      })
    })

    const scanner = page.getByRole('heading', { name: 'Escribe el código' })
    const state = mockSessions.get(context)!
    try {
      await page.goto('/student/scan?escribir=true')
      await expect(scanner).toBeVisible()
      await page.getByRole('textbox', { name: 'Código de la clase' }).fill('123456')
      await page.getByRole('button', { name: 'Registrar', exact: true }).click()
      await first.requested.promise

      state.directoryUnavailable = true
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(page.getByRole('alert')).toHaveText('No se pudo comprobar la sesión.')
      await expect(scanner).toHaveCount(0)

      const completed = page.waitForResponse('**/api/check-ins')
      first.release.resolve()
      const response = await completed
      expect(response.status()).toBe(201)
      expect(await response.finished()).toBeNull()
      await expect(page.getByRole('alert')).toBeVisible()

      state.directoryUnavailable = false
      await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
      await expect(page.getByRole('heading', { name: 'Disfruta la clase' })).toBeVisible()
      await expect(page.getByText('08:04', { exact: true })).toBeVisible()
      expect(receiptChecks).toEqual([
        { expected_email: studentEmail, attempt_id: requests[0].attempt_id }
      ])
      expect(requests).toHaveLength(1)
    } finally {
      first.release.resolve()
    }
  })

  test('focus opens sign-in when the session expires while a QR check-in is pending', async ({
    context,
    page
  }) => {
    await page.clock.setFixedTime(scannedAt)
    const requested = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const received: unknown[] = []
    let receiptReady = false
    await page.route('**/api/check-ins/receipt', (route) =>
      receiptReady
        ? fulfillCheckIn(route, { ...checkInRecord('present', scannedAt), status: 200 })
        : route.fulfill(checkInError(404, 'CHECK_IN_RECEIPT_NOT_FOUND'))
    )
    const saved: StudentAttendance[] = []
    await mockStudentAttendances(context, saved)
    await page.route('**/api/check-ins', async (route) => {
      received.push(route.request().postDataJSON())
      const record = checkInRecord('present', scannedAt)
      if (received.length === 1) {
        requested.resolve()
        await release.promise
        if (record.savedAttendance !== undefined) saved[0] = record.savedAttendance
        await fulfillCheckIn(route, record)
      } else {
        if (record.savedAttendance !== undefined) saved[0] = record.savedAttendance
        await fulfillCheckIn(route, { ...record, status: 200 })
      }
    })

    const original = page.waitForResponse('**/api/check-ins')
    const checkInRequest = { code: '123456', expected_email: studentEmail, attempt_id: attemptId }
    try {
      await page.goto(qr)
      await requested.promise
      await page.clock.setFixedTime(new Date(scannedAt.getTime() + 4 * 60_000))
      await context.clearCookies({ name: 'atempo_access' })
      const sessionCheck = page.waitForResponse('**/api/auth/check-in-session')
      const rejectedRefresh = page.waitForResponse('**/api/auth/refresh')
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      expect((await sessionCheck).status()).toBe(401)
      const response = await rejectedRefresh
      expect(response.status()).toBe(401)
      expect(await response.json()).toMatchObject({ code: 'INVALID_CREDENTIALS' })
      await expect(page.getByText('Entra para registrar tu asistencia.')).toBeVisible()
      expect(await savedCheckIn(page)).toEqual({
        code: qrCode,
        scannedAt: scannedAt.getTime(),
        attemptId,
        submittedBy: studentEmail
      })
      expect(received).toEqual([checkInRequest])
    } finally {
      release.resolve()
    }

    expect(await (await original).finished()).toBeNull()
    await expect(page.getByText('Entra para registrar tu asistencia.')).toBeVisible()
    expect(await legacyArrivals(page)).toEqual([])
    expect(received).toEqual([checkInRequest])

    receiptReady = true
    await signIn(page, studentEmail)
    await expect(page.getByRole('heading', { level: 1, name: 'Disfruta la clase' })).toBeVisible()
    expect(received).toEqual([checkInRequest])
    await expectHistoryMark(page, '08:04')
  })

  test('recovers the receipt from a scanner attempt stored as a QR URL', async ({ page }) => {
    const sessionId = 'c33036e8-de50-4439-a408-8638f0bd39f9'
    const savedAttemptId = 'ec7a3c22-fe8b-4279-a788-872125835ff4'
    const attempt = {
      code: new URL(`/student/check-in?code=123456&session_id=${sessionId}`, page.url()).href,
      attemptId: savedAttemptId,
      scannedAt: scannedAt.getTime(),
      submittedBy: studentEmail
    }
    await signOutStudent(page)
    await page.clock.setFixedTime(new Date(scannedAt.getTime() + 4 * 60_000))
    await page.evaluate(({ key, attempt }) => localStorage.setItem(key, JSON.stringify(attempt)), {
      key: storageKeys.pendingCheckIn,
      attempt
    })
    const receipt = checkInRecord('present', scannedAt, sessionId)
    await mockStudentAttendances(page.context(), [receipt.savedAttendance!])
    await page.route('**/api/check-ins/receipt', async (route) => {
      expect(route.request().postDataJSON()).toEqual({
        expected_email: studentEmail,
        attempt_id: savedAttemptId,
        session_id: sessionId
      })
      await fulfillCheckIn(route, { ...receipt, status: 200 })
    })
    const newPosts: string[] = []
    page.on('request', (request) => {
      if (request.url().endsWith('/api/check-ins')) newPosts.push(request.method())
    })

    await page.reload()
    await expect(page.getByText('Entra para registrar tu asistencia.')).toBeVisible()
    await signIn(page, studentEmail)
    await expect(page).toHaveURL(new RegExp(`/student/registered\\?session_id=${sessionId}$`))
    await expect(page.getByText('09:04', { exact: true })).toBeVisible()
    await expectHistoryMark(page, '09:04')
    expect(newPosts).toEqual([])
  })

  for (const receiptExists of [true, false]) {
    test(`after ten minutes, a submitted QR ${receiptExists ? 'recovers its receipt' : 'is not submitted again'}`, async ({
      page,
      context
    }) => {
      const sessionId = 'c33036e8-de50-4439-a408-8638f0bd39f9'
      const savedAttemptId = 'ec7a3c22-fe8b-4279-a788-872125835ff4'
      const attendance = checkInRecord('present', scannedAt, sessionId)
      await mockStudentAttendances(context, receiptExists ? [attendance.savedAttendance!] : [])
      await signOutStudent(page)
      await page.clock.setFixedTime(new Date(scannedAt.getTime() + 11 * 60_000))
      await page.evaluate(
        ({ key, attempt }) => localStorage.setItem(key, JSON.stringify(attempt)),
        {
          key: storageKeys.pendingCheckIn,
          attempt: {
            code: '123456',
            sessionId,
            scannedAt: scannedAt.getTime(),
            attemptId: savedAttemptId,
            submittedBy: studentEmail
          }
        }
      )
      let receipts = 0
      let posts = 0
      await page.route('**/api/check-ins/receipt', async (route) => {
        receipts += 1
        expect(route.request().postDataJSON()).toEqual({
          expected_email: studentEmail,
          attempt_id: savedAttemptId,
          session_id: sessionId
        })
        if (receiptExists) await fulfillCheckIn(route, { ...attendance, status: 200 })
        else await route.fulfill(checkInError(404, 'CHECK_IN_RECEIPT_NOT_FOUND'))
      })
      await page.route('**/api/check-ins', async (route) => {
        posts += 1
        await route.abort()
      })
      await page.reload()
      await signIn(page, studentEmail)
      if (receiptExists) {
        await expect(page).toHaveURL(new RegExp(`/student/registered\\?session_id=${sessionId}$`))
        await expect(page.getByRole('heading', { name: 'Disfruta la clase' })).toBeVisible()
      } else {
        await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible()
      }
      expect(receipts).toBeGreaterThanOrEqual(1)
      expect(posts).toBe(0)
    })
  }

  test('retains an expired attempt after a 404 and recovers a later receipt without reposting', async ({
    page,
    context
  }) => {
    const sessionId = 'c33036e8-de50-4439-a408-8638f0bd39f9'
    const oldAttempt = 'ec7a3c22-fe8b-4279-a788-872125835ff4'
    const attendance = checkInRecord('present', scannedAt, sessionId)
    const saved: StudentAttendance[] = []
    await mockStudentAttendances(context, saved)
    await signOutStudent(page)
    await page.clock.setFixedTime(new Date(scannedAt.getTime() + 11 * 60_000))
    await page.evaluate(
      ({ key, email, id, attempt, timestamp }) =>
        localStorage.setItem(
          key,
          JSON.stringify({
            code: '123456',
            sessionId: id,
            scannedAt: timestamp,
            attemptId: attempt,
            submittedBy: email
          })
        ),
      {
        key: storageKeys.pendingCheckIn,
        email: studentEmail,
        id: sessionId,
        attempt: oldAttempt,
        timestamp: scannedAt.getTime()
      }
    )
    let available = false
    let posts = 0
    let lookups = 0
    await page.route('**/api/check-ins/receipt', async (route) => {
      lookups++
      if (!available) return route.fulfill(checkInError(404, 'CHECK_IN_RECEIPT_NOT_FOUND'))
      return fulfillCheckIn(route, { ...attendance, status: 200 })
    })
    await page.route('**/api/check-ins', async (route) => {
      posts++
      await route.abort()
    })
    await page.reload()
    await signIn(page, studentEmail)
    await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible()
    await expect.poll(() => lookups).toBeGreaterThanOrEqual(1)
    const pending = await page.evaluate(
      (key) => sessionStorage.getItem(key),
      storageKeys.submittedCheckIn
    )
    expect(JSON.parse(pending!)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ attemptId: oldAttempt, submittedBy: studentEmail })
      ])
    )
    saved.push(attendance.savedAttendance!)
    available = true
    await page.reload()
    await expect
      .poll(() => page.evaluate((key) => sessionStorage.getItem(key), storageKeys.submittedCheckIn))
      .toBeNull()
    await expect(page).toHaveURL(/\/student\/registered/)
    await page.goto('/student/dashboard')
    await page.getByRole('link', { name: 'Resumen', exact: true }).click()
    await expect(page.getByRole('cell', { name: '09:04', exact: true })).toBeVisible()
    expect(posts).toBe(0)
  })

  test('keeps a recently rotated attempt after a 404 and recovers a later receipt without reposting', async ({
    page,
    context
  }) => {
    const sessionId = 'c33036e8-de50-4439-a408-8638f0bd39f9'
    const oldAttempt = 'ec7a3c22-fe8b-4279-a788-872125835ff4'
    const attendance = checkInRecord('present', scannedAt, sessionId)
    const saved: StudentAttendance[] = []
    await mockStudentAttendances(context, saved)
    await signOutStudent(page)
    await page.clock.setFixedTime(new Date(scannedAt.getTime() + 31_000))
    await page.evaluate(
      ({ key, email, id, attempt, timestamp }) =>
        localStorage.setItem(
          key,
          JSON.stringify({
            code: '123456',
            sessionId: id,
            scannedAt: timestamp,
            attemptId: attempt,
            submittedBy: email
          })
        ),
      {
        key: storageKeys.pendingCheckIn,
        email: studentEmail,
        id: sessionId,
        attempt: oldAttempt,
        timestamp: scannedAt.getTime()
      }
    )
    let available = false
    let posts = 0
    let lookups = 0
    await page.route('**/api/check-ins/receipt', async (route) => {
      lookups++
      if (!available) return route.fulfill(checkInError(404, 'CHECK_IN_RECEIPT_NOT_FOUND'))
      return fulfillCheckIn(route, { ...attendance, status: 200 })
    })
    await page.route('**/api/check-ins', async (route) => {
      posts++
      await route.abort()
    })
    await page.reload()
    await signIn(page, studentEmail)
    await expect(page.getByRole('button', { name: /intentar/i })).toBeVisible()
    await expect.poll(() => lookups).toBeGreaterThanOrEqual(1)
    const pending = await page.evaluate(
      (key) => sessionStorage.getItem(key),
      storageKeys.submittedCheckIn
    )
    expect(JSON.parse(pending!)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ attemptId: oldAttempt, submittedBy: studentEmail })
      ])
    )
    saved.push(attendance.savedAttendance!)
    available = true
    await page.reload()
    await expect
      .poll(() => page.evaluate((key) => sessionStorage.getItem(key), storageKeys.submittedCheckIn))
      .toBeNull()
    await expect(page).toHaveURL(/\/student\/registered/)
    await page.goto('/student/dashboard')
    await page.getByRole('link', { name: 'Resumen', exact: true }).click()
    await expect(page.getByRole('cell', { name: '09:04', exact: true })).toBeVisible()
    expect(posts).toBe(0)
  })

  test('does not recover an old submitted QR for a different student', async ({ page }) => {
    await signOutStudent(page)
    await page.clock.setFixedTime(new Date(scannedAt.getTime() + 11 * 60_000))
    const ownAttemptId = 'c33036e8-de50-4439-a408-8638f0bd39f9'
    await page.evaluate(
      ({ key, attempt }) => sessionStorage.setItem(key, JSON.stringify([attempt])),
      {
        key: storageKeys.submittedCheckIn,
        attempt: {
          code: '654321',
          scannedAt: scannedAt.getTime(),
          attemptId: ownAttemptId,
          submittedBy: studentEmail
        }
      }
    )
    await page.evaluate(({ key, attempt }) => localStorage.setItem(key, JSON.stringify(attempt)), {
      key: storageKeys.pendingCheckIn,
      attempt: {
        code: '123456',
        scannedAt: scannedAt.getTime(),
        attemptId: 'ec7a3c22-fe8b-4279-a788-872125835ff4',
        submittedBy: 'otra@clase.test'
      }
    })
    const calls: { path: string; body: unknown }[] = []
    await page.route(/\/api\/check-ins(?:\/receipt)?$/, async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      calls.push({ path, body: request.postDataJSON() })
      if (path.endsWith('/receipt')) {
        await route.fulfill(checkInError(404, 'CHECK_IN_RECEIPT_NOT_FOUND'))
      } else {
        await route.abort()
      }
    })
    await page.reload()
    const ownReceipt = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/check-ins/receipt') &&
        response.request().postDataJSON().attempt_id === ownAttemptId
    )
    await signIn(page, studentEmail)
    await expect(page).toHaveURL(/\/student\/dashboard/)
    await ownReceipt
    await expect
      .poll(() => page.evaluate((key) => localStorage.getItem(key), storageKeys.pendingCheckIn))
      .toBeNull()
    const submitted = await page.evaluate(
      (key) => sessionStorage.getItem(key),
      storageKeys.submittedCheckIn
    )
    expect(JSON.parse(submitted!)).toEqual(
      expect.arrayContaining([expect.objectContaining({ submittedBy: 'otra@clase.test' })])
    )
    expect(calls.length).toBeGreaterThanOrEqual(1)
    for (const call of calls) {
      expect(call).toEqual({
        path: '/api/check-ins/receipt',
        body: { expected_email: studentEmail, attempt_id: ownAttemptId }
      })
    }
  })

  for (const mode of ['camera', 'manual code'] as const) {
    test(`the integrated scanner preserves a ${mode} attempt through session expiration`, async ({
      context,
      page,
      baseURL
    }) => {
      const code = mode === 'camera' ? new URL(qr, baseURL!).href : '123456'
      if (mode === 'camera') await readCodeOnceWithCamera(page, code)

      const {
        requests,
        held: [attempt]
      } = await delayCheckIns(page, 1, scannedAt)
      const original = page.waitForResponse('**/api/check-ins')
      let committed = false
      await page.route('**/api/check-ins/receipt', (route) =>
        committed
          ? fulfillCheckIn(route, { ...checkInRecord('present', scannedAt), status: 200 })
          : route.fulfill(checkInError(404, 'CHECK_IN_RECEIPT_NOT_FOUND'))
      )
      const expected = { code: '123456', expected_email: studentEmail, attempt_id: attemptId }
      await page.clock.setFixedTime(scannedAt)
      try {
        if (mode === 'camera') {
          await page.goto('/student/scan')
          await expect(page.getByRole('heading', { name: 'Escanea el QR' })).toBeVisible()
        } else {
          await page.goto('/student/scan?escribir=true')
          await page.getByRole('textbox', { name: 'Código de la clase' }).fill(code)
          await page.getByRole('button', { name: 'Registrar', exact: true }).click()
        }
        await attempt.requested.promise
        await page.clock.setFixedTime(new Date(scannedAt.getTime() + 4 * 60_000))
        await context.clearCookies({ name: 'atempo_access' })
        const identity = page.waitForResponse('**/api/auth/me')
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        expect((await identity).status()).toBe(401)
        await expect(page.getByText('Entra para registrar tu asistencia.')).toBeVisible()
        expect(await savedCheckIn(page)).toEqual({
          code: mode === 'camera' ? qrCode : code,
          scannedAt: scannedAt.getTime(),
          attemptId,
          submittedBy: studentEmail
        })
        expect(requests).toEqual([expected])
      } finally {
        attempt.release.resolve()
      }

      expect(await (await original).finished()).toBeNull()
      committed = true
      expect(await legacyArrivals(page)).toEqual([])
      await signIn(page, studentEmail)
      await expect(page.getByRole('heading', { level: 1, name: 'Disfruta la clase' })).toBeVisible()
      expect(requests).toEqual([expected])
      await expectHistoryMark(page, '08:04')
    })
  }

  test('two cross-tab logouts preserve the first scan time through QR sign-in and retry', async ({
    context,
    page
  }) => {
    const qrTab = await context.newPage()
    await qrTab.clock.setFixedTime(scannedAt)
    const {
      requests,
      held: [first]
    } = await delayCheckIns(qrTab, 1, scannedAt)
    let committed = false
    await qrTab.route('**/api/check-ins/receipt', (route) =>
      committed
        ? fulfillCheckIn(route, { ...checkInRecord('present', scannedAt), status: 200 })
        : route.fulfill(checkInError(404, 'CHECK_IN_RECEIPT_NOT_FOUND'))
    )
    const pending = {
      code: qrCode,
      scannedAt: scannedAt.getTime(),
      attemptId,
      submittedBy: studentEmail
    }
    const expected = { code: '123456', expected_email: studentEmail, attempt_id: attemptId }
    const loginHint = qrTab.getByText('Entra para registrar tu asistencia.')

    try {
      const firstResponse = qrTab.waitForResponse('**/api/check-ins')
      await qrTab.goto(qr)
      await first.requested.promise
      await qrTab.clock.setFixedTime(new Date(scannedAt.getTime() + 4 * 60_000))
      await signOutStudent(page)
      await expect(loginHint).toBeVisible()
      expect(await savedCheckIn(qrTab)).toEqual(pending)
      await signIn(qrTab, studentEmail)
      await expect(qrTab.getByRole('heading', { name: /no se ha podido registrar/i })).toBeVisible()
      await page.goto('/student/dashboard')
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada')
      await qrTab.clock.setFixedTime(new Date(scannedAt.getTime() + 8 * 60_000))
      await signOutStudent(page)
      await expect(loginHint).toBeVisible()
      expect(await savedCheckIn(qrTab)).toEqual(pending)
      first.release.resolve()
      expect(await (await firstResponse).finished()).toBeNull()
      committed = true
      expect(await legacyArrivals(qrTab)).toEqual([])

      await qrTab.clock.setFixedTime(new Date(scannedAt.getTime() + 11 * 60_000))
      await signIn(qrTab, studentEmail)
      await expect(qrTab).toHaveURL(/\/student\/registered/)
      expect(requests).toEqual([expected])
      expect(await legacyArrivals(qrTab)).toEqual([])
    } finally {
      first.release.resolve()
    }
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

  for (const [description, receipt] of [
    ['a mark without an arrival', { status: 'absent', checkedInAt: null, updatedAt: null }],
    ['an arrival without a revision', arrival]
  ] as const) {
    test(`reports a service failure for a receipt containing ${description}`, async ({ page }) => {
      await seedCheckInHistory(page)
      await page.evaluate(
        ({ key, attempt }) => sessionStorage.setItem(key, JSON.stringify([attempt])),
        {
          key: storageKeys.submittedCheckIn,
          attempt: {
            code: qrCode,
            scannedAt: scannedAt.getTime(),
            attemptId: 'ec7a3c22-fe8b-4279-a788-872125835ff4',
            submittedBy: studentEmail
          }
        }
      )
      const received = await mockCheckIns(page.context(), () => checkInError(401, 'INVALID_TOKEN'))
      await page.route('**/api/check-ins/receipt', (route) => route.fulfill({ json: receipt }))
      await page.goto(qr)
      await expect(page.getByRole('heading', { name: /no se ha podido registrar/i })).toBeVisible()
      expect(received).toEqual([])
      await expectAccountsUnchanged(page)
    })
  }

  test('a receipt lookup 401 retains the original attempt and recovers after sign-in', async ({
    page,
    context
  }) => {
    await page.evaluate(
      ({ key, attempt }) => sessionStorage.setItem(key, JSON.stringify([attempt])),
      {
        key: storageKeys.submittedCheckIn,
        attempt: {
          code: qrCode,
          scannedAt: scannedAt.getTime(),
          attemptId: 'ec7a3c22-fe8b-4279-a788-872125835ff4',
          submittedBy: studentEmail
        }
      }
    )
    const received = await mockCheckIns(context, () => checkInError(500, 'UNEXPECTED_POST'))
    const receipt = checkInRecord('present', scannedAt)
    // A receipt and its attendance are saved together, even across sign-in.
    await mockStudentAttendances(context, [receipt.savedAttendance!])
    let lookups = 0
    await page.route('**/api/check-ins/receipt', (route) => {
      expect(route.request().postDataJSON().attempt_id).toBe('ec7a3c22-fe8b-4279-a788-872125835ff4')
      lookups += 1
      return lookups === 1
        ? route.fulfill(checkInError(401, 'INVALID_TOKEN'))
        : fulfillCheckIn(route, { ...receipt, status: 200 })
    })
    await page.goto(qr)
    await expect(page.getByText(/entra para registrar tu asistencia/i)).toBeVisible()
    await signIn(page, studentEmail)
    await expect(page).toHaveURL(/\/student\/registered/)
    await expect(page.getByRole('heading', { name: 'Disfruta la clase' })).toBeVisible()
    expect(lookups).toBe(2)
    expect(received).toEqual([])
  })

  test('a POST rejected after logout requires a fresh code after sign-in', async ({
    context,
    page
  }) => {
    const saved: StudentAttendance[] = []
    await mockStudentAttendances(context, saved)
    const qrTab = await context.newPage()
    const requested = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const posts: string[] = []
    await qrTab.route('**/api/check-ins', async (route) => {
      posts.push(route.request().postDataJSON().code)
      if (posts.length === 1) {
        requested.resolve()
        await release.promise
        await route.fulfill(checkInError(401, 'INVALID_TOKEN'))
      } else {
        const answer = checkInRecord('present', scannedAt)
        saved.push(answer.savedAttendance!)
        await fulfillCheckIn(route, answer)
      }
    })
    await mockMissingReceipt(qrTab)
    try {
      const response = qrTab.waitForResponse('**/api/check-ins')
      await qrTab.goto(qr)
      await requested.promise
      await signOutStudent(page)
      await expect(qrTab.getByText('Entra para registrar tu asistencia.')).toBeVisible()
      expect(await savedCheckIn(qrTab)).toEqual(
        expect.objectContaining({ submittedBy: studentEmail })
      )
      release.resolve()
      expect((await response).status()).toBe(401)
      await expect
        .poll(() => savedCheckIn(qrTab))
        .toEqual(expect.objectContaining({ requiresFreshCode: true }))
      await signIn(qrTab, studentEmail)
      await expect(qrTab.getByRole('heading', { name: 'Este QR ya no vale' })).toBeVisible()
      expect(posts).toEqual(['123456'])
      await qrTab.goto(qr.replace('123456', '654321'))
      await expect(qrTab).toHaveURL(/\/student\/registered/)
      expect(posts).toEqual(['123456', '654321'])
    } finally {
      release.resolve()
      await qrTab.close()
    }
  })

  for (const [description, body] of [
    ['empty', ''],
    ['malformed', '{']
  ]) {
    test(`asks for a fresh QR after signing in again for a 401 with ${description} content`, async ({
      page
    }) => {
      await mockMissingReceipt(page)
      const answers = [{ status: 401, body }, checkInRecord('present', scannedAt)]
      const received = await mockCheckIns(page.context(), () => answers.shift()!)
      await page.goto(qr)
      await expect(page.getByText(/entra para registrar tu asistencia/i)).toBeVisible()
      await signIn(page, exampleStudent.email)
      await expect(page.getByRole('heading', { name: 'Este QR ya no vale' })).toBeVisible()
      expect(received).toEqual(['123456'])
      await page.goto(qr.replace('123456', '654321'))
      await expect(page).toHaveURL(/\/student\/registered/)
      expect(received).toEqual(['123456', '654321'])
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

test('asks an unverified new administrator to verify their email and sign in again', async ({
  page,
  context
}) => {
  let pending = true
  await context.route(apiPath, async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/logout')) {
      pending = false
      return route.fulfill({ json: { success: true } })
    }
    if (path.endsWith('/login')) {
      return route.fulfill({
        json: { email: 'admin@example.test', profile: 'admin', person: null }
      })
    }
    if (path.endsWith('/me') && pending) {
      return route.fulfill({ json: { email: 'admin@example.test', person: null } })
    }
    return route.fulfill({ status: 401, json: { code: 'INVALID_TOKEN' } })
  })

  await openAppRetryingOnce(page, '/admin')
  await expect(page.getByRole('alert')).toContainText('verifica la dirección')
  await page.getByRole('button', { name: 'Ir a iniciar sesión' }).click()
  await expect(page.getByRole('heading', { name: /administración/i })).toBeVisible()
})

test('requires a class selection for manual check-in and sends its session', async ({ page }) => {
  const first = '11111111-1111-4111-8111-111111111111'
  const second = '22222222-2222-4222-8222-222222222222'
  await page.route('**/api/students/me/next-scheduled-session?*', (route) =>
    route.fulfill({
      json: {
        session: null,
        open_sessions: [
          {
            session_id: first,
            date: '2026-12-12',
            starts_at: '10:00',
            course_name: 'Primera clase'
          },
          {
            session_id: second,
            date: '2026-12-12',
            starts_at: '10:00',
            course_name: 'Segunda clase'
          }
        ]
      }
    })
  )
  const request = Promise.withResolvers<{ code: string; session_id: string }>()
  await page.route('**/api/check-ins', (route) => {
    request.resolve(route.request().postDataJSON())
    return route.fulfill(checkInError(400, 'CHECK_IN_CODE_INVALID'))
  })
  await page.goto('/')
  await signIn(page, studentEmail)
  await expect(page).toHaveURL(/\/student\/dashboard/)
  await page.goto('/student/scan?escribir=true')
  await page.getByLabel('Código de la clase').fill('123456')
  const button = page.getByRole('button', { name: 'Registrar', exact: true })
  await expect(button).toBeDisabled()
  await page.getByLabel('Elige tu clase').selectOption(second)
  await button.click()
  expect(await request.promise).toMatchObject({
    code: '123456',
    session_id: second,
    method: 'manual'
  })
  await expect(
    page.getByText('Ese código no es de esta clase. Revísalo y prueba otra vez.')
  ).toBeVisible()
})

test('manual check-in shows when there are no open classes', async ({ page }) => {
  await page.route('**/api/students/me/next-scheduled-session?*', (route) =>
    route.fulfill({ json: { session: null, open_sessions: [] } })
  )
  await page.goto('/')
  await signIn(page, studentEmail)
  await expect(page).toHaveURL(/\/student\/dashboard/)
  await page.goto('/student/scan?escribir=true')
  await expect(page.getByRole('status')).toContainText('No tienes clases abiertas para fichar.')
  await page.getByLabel('Código de la clase').fill('123456')
  await expect(page.getByRole('button', { name: 'Registrar', exact: true })).toBeDisabled()
})

test('shows the rejection of a colliding planned QR', async ({ page }) => {
  const sessionId = '11111111-1111-4111-8111-111111111111'
  await page.route('**/api/check-ins', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      code: '123456',
      session_id: sessionId,
      method: 'qr'
    })
    return route.fulfill(checkInError(400, 'CHECK_IN_CODE_INVALID'))
  })
  await page.goto('/')
  await signIn(page, studentEmail)
  await expect(page).toHaveURL(/\/student\/dashboard/)
  await page.goto(`/student/check-in?code=123456&session_id=${sessionId}`)
  await expect(page.getByRole('heading', { name: 'Este QR no es de tu clase' })).toBeVisible()
})
