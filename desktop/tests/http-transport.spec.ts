import { expect, test, type Page } from '@playwright/test'
import { launchHiddenElectron } from './helpers/electron'
import { registerBuiltMain } from './helpers/main-process'
import {
  openBuiltRenderer,
  startStub,
  type Request,
  type Stub,
  type StubReply
} from './helpers/routerStub'
import { FakeAdminServer } from './adminApiFake'
import {
  belongsToAdminOrganization,
  isAdminRequest,
  isContractRequest,
  sendRouterRequest,
  sendWithRefresh
} from '../src/main/routerRequest'
import type { AuthUser } from '../src/preload/auth'
import type { RouterRequest, RouterResponse } from '../src/preload/router'
import type { AttendanceRecord } from '../src/renderer/src/api/contract'
import { createHttpTransport, type SendToRouter } from '../src/renderer/src/api/httpTransport'
import { localDay } from '../src/renderer/src/api/isoTime'
import { sampleSession, sampleStudents } from '../src/renderer/src/api/fixtures'
import { organizationExample } from '../src/renderer/src/organization/organizationExample'
import { exampleStudent } from '../src/renderer/src/student/studentExample'
import { checkInUrlFor } from '../src/renderer/src/panel/classCode'
import { teacherDemoAccount } from '../src/renderer/src/login/teacherDemoAccount'
import en from '../src/renderer/src/locales/en.json'
import es from '../src/renderer/src/locales/es.json'
import { invalidAttendanceTimestamps, mixedTimestampHistory } from './studentHistoryTestData'

const nextClassPath = '/students/me/next-scheduled-session'

const teacherIdentity: AuthUser = {
  email: 'docente@organizacion.test',
  person: {
    id: 'real-teacher',
    organization_id: 'org-planning',
    first_name: 'Nuria',
    last_name: 'López',
    roles: ['teacher'],
    invitation_status: 'active'
  }
}

const connectedStudent: AuthUser = {
  email: 'ines@organizacion.test',
  person: {
    id: 'planned-student',
    first_name: 'Inés',
    last_name: 'Mora',
    organization_id: 'org-planning',
    roles: ['student'],
    invitation_status: 'active'
  }
}

async function logInTeacher(page: Page): Promise<void> {
  await page.getByLabel(es.login.form.email, { exact: true }).fill(teacherIdentity.email)
  await page.getByLabel(es.login.form.password, { exact: true }).fill('test-password')
  await page.getByRole('button', { name: es.login.form.submit, exact: true }).click()
}

function throughMain(url: string, token: string | null = null, timeout = 10_000): SendToRouter {
  return (request) => sendRouterRequest(url, token, request, timeout)
}

test('sends each operation to its contract route with the access token', async () => {
  const stub = await startStub(() => ({ status: 200, body: {} }))
  try {
    const client = createHttpTransport(throughMain(stub.url, 'token-123'))
    await client.listSessions('2026-11-23')
    await client.listSessions()
    await client.getSession('session 1')
    await client.listAttendances('s1')
    await client.openSession('s1')
    await client.closeSession('s1')
    await client.getCheckInCode('s1')
    await client.correctAttendance('s1', 'student-ada', { status: 'late', reason: 'Bus' })
    await client.listCourseStudents('course-ai')
    expect(stub.requests.map(({ method, url, body }) => ({ method, url, body }))).toEqual([
      { method: 'GET', url: '/sessions?date=2026-11-23', body: undefined },
      { method: 'GET', url: '/sessions', body: undefined },
      { method: 'GET', url: '/sessions/session%201', body: undefined },
      { method: 'GET', url: '/sessions/s1/attendances', body: undefined },
      { method: 'POST', url: '/sessions/s1/open', body: undefined },
      { method: 'POST', url: '/sessions/s1/close', body: undefined },
      { method: 'GET', url: '/sessions/s1/check-in-code', body: undefined },
      {
        method: 'PUT',
        url: '/sessions/s1/attendances/student-ada',
        body: { status: 'late', reason: 'Bus' }
      },
      { method: 'GET', url: '/courses/course-ai/students', body: undefined }
    ])
    expect(stub.requests.every((request) => request.authorization === 'Bearer token-123')).toBe(
      true
    )
  } finally {
    await stub.close()
  }
})

test('allows only the declared desktop admin operations for the selected organization', () => {
  const request = {
    method: 'POST',
    path: '/organizations/org/courses?view=planning',
    idempotencyKey: 'fe0fe5fb-8a01-4b79-ae18-3673bdac3ce6'
  } as const
  expect(isContractRequest(request)).toBe(true)
  expect(isAdminRequest(request)).toBe(true)
  expect(belongsToAdminOrganization(request, 'org')).toBe(true)
  expect(belongsToAdminOrganization(request, 'other')).toBe(false)
  expect(isContractRequest({ ...request, path: '/organizations/org/courses' })).toBe(false)
  expect(isContractRequest({ ...request, idempotencyKey: 'invalid' })).toBe(false)
  expect(isContractRequest({ method: 'PATCH', path: '/people/person' })).toBe(true)
  expect(isContractRequest({ method: 'PATCH', path: '/people/%2fother' })).toBe(false)
})

test('main only forwards the contract routes', () => {
  expect(isContractRequest({ method: 'GET', path: '/sessions' })).toBe(true)
  expect(isContractRequest({ method: 'GET', path: '/sessions?date=2026-11-23' })).toBe(true)
  expect(isContractRequest({ method: 'GET', path: '/sessions?course=unknown' })).toBe(false)
  expect(isContractRequest({ method: 'PUT', path: '/sessions/s1/attendances/a' })).toBe(true)
  expect(isContractRequest({ method: 'GET', path: '/students/me/attendances' })).toBe(true)
  expect(isContractRequest({ method: 'GET', path: '/students/me/attendances?studentId=ada' })).toBe(
    false
  )
  expect(isContractRequest({ method: 'POST', path: '/students/me/attendances' })).toBe(false)
  expect(isContractRequest({ method: 'GET', path: '/auth/me' })).toBe(false)
  expect(isContractRequest({ method: 'DELETE', path: '/sessions/s1' })).toBe(false)
  expect(isContractRequest({ method: 'POST', path: '/sessions/s1/attendances' })).toBe(false)
  expect(isContractRequest({ method: 'GET', path: '/sessions/../auth/me' })).toBe(false)
  expect(isContractRequest({ method: 'GET', path: '/sessions/..' })).toBe(false)
  expect(isContractRequest({ method: 'GET', path: '/sessions/%2e%2e/attendances' })).toBe(false)
  expect(isContractRequest({ method: 'GET', path: '/sessions/%2E%2e' })).toBe(false)
  expect(isContractRequest({ method: 'POST', path: '/sessions/.%2e/open' })).toBe(false)
  expect(isContractRequest({ method: 'POST', path: '/sessions/%2e%2e/open' })).toBe(false)
  expect(isContractRequest({ method: 'GET', path: '/courses/%2e%2e/students' })).toBe(false)
  expect(isContractRequest({ method: 'PUT', path: '/sessions/x/attendances/%2e%2e' })).toBe(false)
  expect(isContractRequest({ method: 'GET', path: '/sessions/a%5Cb' })).toBe(false)
  expect(isContractRequest({ method: 'GET', path: '/sessions/%E0%A4%A' })).toBe(false)
  expect(isContractRequest({ method: 'GET', path: '/sessions/session%201' })).toBe(true)
  expect(isContractRequest({ method: 'GET', path: '/sessions/a%2Fb' })).toBe(false)
  expect(isContractRequest('GET /sessions')).toBe(false)

  for (const zone of [
    'UTC',
    'Europe%2FMadrid',
    'America%2FArgentina%2FBuenos_Aires',
    'Etc%2FGMT%2B5'
  ]) {
    expect(isContractRequest({ method: 'GET', path: `${nextClassPath}?time_zone=${zone}` })).toBe(
      true
    )
  }
  for (const query of [
    '',
    '?time_zone=',
    '?time_zone=Europe/Madrid',
    '?time_zone=Europe%2GParis',
    '?time_zone=UTC&time_zone=Europe%2FMadrid',
    '?time_zone=UTC&studentId=ada'
  ]) {
    expect(isContractRequest({ method: 'GET', path: `${nextClassPath}${query}` })).toBe(false)
  }
  expect(
    isContractRequest({ method: 'GET', path: '/students/ada/next-scheduled-session?time_zone=UTC' })
  ).toBe(false)
  expect(isContractRequest({ method: 'POST', path: `${nextClassPath}?time_zone=UTC` })).toBe(false)

  const dashboardPath = '/organization/dashboard'
  expect(
    isContractRequest({ method: 'GET', path: `${dashboardPath}?time_zone=Europe%2FMadrid` })
  ).toBe(true)
  expect(
    isContractRequest({
      method: 'GET',
      path: `${dashboardPath}?time_zone=America%2FArgentina%2FBuenos_Aires`
    })
  ).toBe(true)
  for (const path of [
    dashboardPath,
    `${dashboardPath}?time_zone=`,
    `${dashboardPath}?time_zone=Europe/Madrid`,
    `${dashboardPath}?time_zone=UTC&time_zone=Europe%2FMadrid`,
    `${dashboardPath}?time_zone=UTC&organizationId=org`,
    `${dashboardPath}/members?time_zone=UTC`
  ]) {
    expect(isContractRequest({ method: 'GET', path })).toBe(false)
  }
  expect(isContractRequest({ method: 'POST', path: `${dashboardPath}?time_zone=UTC` })).toBe(false)
})

const studentHistoryPath = '/students/me/attendances'
const studentToken = 'test-student-access'
const historyReadCount = 5 + invalidAttendanceTimestamps.length * 2

async function exerciseStudentHistory(
  page: Page,
  setHistory: (reply: StubReply) => void
): Promise<void> {
  await page.getByLabel('Correo', { exact: true }).fill(connectedStudent.email)
  await page.getByLabel('Contraseña', { exact: true }).fill('auth0-test-password')
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page).toHaveURL(/#\/student\/dashboard$/)
  await expect(
    page.getByText(es.student.dashboard.welcome.replace('{name}', 'Inés Mora'), { exact: true })
  ).toBeVisible()
  await page.getByRole('button', { name: 'Registrar asistencia', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Abrir el portal web' })).toHaveAttribute(
    'href',
    /\/student\/scan\?escribir=true$/
  )
  await expect(page.getByRole('button', { name: 'Escanear', exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: 'Volver', exact: true }).click()
  await page.getByRole('button', { name: 'Resumen de asistencia', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('Cargando el historial')
  await expect(page.getByText('Todavía no tienes clases.', { exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)

  const rows = page.locator('ul.list li')
  const simulateFocus = (): Promise<boolean> =>
    page.evaluate(() => window.dispatchEvent(new Event('focus')))
  setHistory({ status: 503, body: {} })
  await simulateFocus()
  await expect(page.getByRole('alert')).toContainText('No se pudo cargar el historial')
  await expect(page.getByText('Todavía no tienes clases.', { exact: true })).toHaveCount(0)
  const retry = page.getByRole('button', { name: 'Reintentar', exact: true })
  setHistory({ status: 200, body: mixedTimestampHistory })
  await retry.click()
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText(/11 nov.*08:42.*Presente/)
  await expect(rows.nth(1)).toContainText(/10 nov.*23:59.*Tarde/)
  await expect(rows.nth(2)).toContainText(/9 nov.*—.*Ausente/)

  const [studentRow] = mixedTimestampHistory
  for (const checkedInAt of invalidAttendanceTimestamps) {
    setHistory({ status: 200, body: [{ ...studentRow, checkedInAt }] })
    await simulateFocus()
    await expect(page.getByRole('alert')).toContainText('No se pudo cargar el historial')
    await expect(rows).toHaveCount(0)
    setHistory({ status: 200, body: mixedTimestampHistory })
    await retry.click()
    await expect(rows).toHaveCount(3)
    await expect(rows.first()).toContainText('08:42')
  }

  setHistory({ status: 200, body: [{ ...studentRow, status: 'late' }] })
  await simulateFocus()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText(/11 nov.*08:42.*Tarde/)

  setHistory({ status: 401, body: { code: 'UNAUTHENTICATED' } })
  await simulateFocus()
  await expect(page).toHaveURL(/#\/$/)
  await expect(rows).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
}

test('loads student history through the Electron main session, refreshes on focus and handles expiry', async () => {
  test.skip(
    process.platform !== 'darwin',
    'The hidden Electron harness is available on macOS only.'
  )
  let history: StubReply = { status: 200, body: [], delay: 500 }
  const stub = await startStub(({ url, authorization }) => {
    if (url === '/auth/login') {
      return {
        status: 200,
        body: { accessToken: studentToken, refreshToken: 'test-student-refresh' }
      }
    }
    if (url === '/auth/me' && authorization === `Bearer ${studentToken}`) {
      return { status: 200, body: connectedStudent }
    }
    if (url === studentHistoryPath && authorization === `Bearer ${studentToken}`) return history
    return { status: 401, body: {} }
  })
  const originalUrl = process.env.ATEMPO_API_ROUTER_URL
  process.env.ATEMPO_API_ROUTER_URL = stub.url
  try {
    const app = await launchHiddenElectron(['--api-transport=http'])
    try {
      await exerciseStudentHistory(await app.firstWindow(), (reply) => {
        history = reply
      })
      const historyRequests = stub.requests.filter(({ url }) => url === studentHistoryPath)
      expect(historyRequests).toHaveLength(historyReadCount)
      expect(
        historyRequests.every(({ authorization }) => authorization === `Bearer ${studentToken}`)
      ).toBe(true)
      expect(stub.requests.filter(({ url }) => url === '/auth/refresh')).toHaveLength(1)
    } finally {
      await app.close()
    }
  } finally {
    if (originalUrl === undefined) delete process.env.ATEMPO_API_ROUTER_URL
    else process.env.ATEMPO_API_ROUTER_URL = originalUrl
    await stub.close()
  }
})

test('HTTP login checks identity and refresh failures preserve the admin form until rejection is confirmed', async ({
  page
}, testInfo) => {
  const adminEmail = 'admin@organizacion.test'
  const unsupportedEmail = teacherDemoAccount.email
  const coursePath = '/organizations/org-neoland/courses/course-web?view=planning'
  const directory = new FakeAdminServer()
  directory.people[0] = { ...directory.people[0], email: adminEmail, roles: ['organization_admin'] }
  directory.courses[0].teacher_id = 'person-teacher'
  let renewal: 'unused' | 'unavailable' | 'renewed' | 'rejected' = 'unused'
  const stub = await startStub(({ url, authorization, method, body }) => {
    if (url === '/auth/login') {
      const email = (body as { email?: string }).email
      if (email === unsupportedEmail) {
        return {
          status: 200,
          body: { accessToken: 'unsupported', refreshToken: 'unsupported-refresh' }
        }
      }
      if (email === adminEmail) {
        return { status: 200, body: { accessToken: 'admin', refreshToken: 'admin-refresh' } }
      }
      return { status: 401, body: {} }
    }
    if (url === '/auth/me') {
      if (authorization === 'Bearer unsupported') {
        return { status: 200, body: { email: unsupportedEmail, person: null, demoAccount: 'true' } }
      }
      if (authorization === 'Bearer admin' || authorization === 'Bearer renewed') {
        return {
          status: 200,
          body: { email: adminEmail, person: directory.sessionPerson(adminEmail) }
        }
      }
      return { status: 401, body: {} }
    }
    if (url === '/auth/logout') return { status: 200, body: {} }
    if (url === '/auth/refresh') {
      if (renewal === 'unavailable') return { status: 503, body: {} }
      if (renewal === 'renewed') return { status: 200, body: { token: 'renewed' } }
      return { status: 401, body: {} }
    }
    if (
      url === coursePath &&
      method === 'PATCH' &&
      (renewal === 'rejected' || (renewal !== 'unused' && authorization !== 'Bearer renewed'))
    ) {
      return { status: 401, body: { code: 'UNAUTHENTICATED' } }
    }
    const result = directory.handle(method, url, body)
    return { status: result.status, body: result.json }
  })
  let main: Awaited<ReturnType<typeof registerBuiltMain>> | undefined
  try {
    main = await registerBuiltMain(stub.url, testInfo.outputPath('main-user-data'))
    await page.exposeFunction('invokeMain', main.invoke)
    await page.addInitScript(() => {
      const invoke = Reflect.get(window, 'invokeMain')
      Object.defineProperty(window, 'api', {
        value: {
          auth: {
            isConfigured: () => invoke('auth:is-configured'),
            login: (credentials: unknown) => invoke('auth:login', credentials),
            me: () => invoke('auth:me'),
            logout: () => invoke('auth:logout')
          },
          router: { request: (request: RouterRequest) => invoke('api:request', request) }
        }
      })
    })
    await openBuiltRenderer(page, 'es', '?apiTransport=http')
    const enter = page.getByRole('button', { name: 'Entrar', exact: true })
    const submit = async (email: string): Promise<void> => {
      await page.getByLabel('Correo', { exact: true }).fill(email)
      await page.getByLabel('Contraseña', { exact: true }).fill('test-password')
      await enter.click()
    }
    const byPath = (path: string): Request[] => stub.requests.filter(({ url }) => url === path)
    await submit(unsupportedEmail)
    await expect(page.getByRole('alert')).toBeVisible()
    await expect
      .poll(() => byPath('/auth/logout').map(({ body }) => body))
      .toEqual([{ refreshToken: 'unsupported-refresh' }])
    expect(byPath('/auth/me').map(({ authorization }) => authorization)).toEqual([
      'Bearer unsupported'
    ])
    await expect(main.invoke('auth:me')).resolves.toBeNull()
    expect(byPath('/auth/me')).toHaveLength(1)

    await submit(adminEmail)
    await expect(page.getByText('Neoland', { exact: true })).toBeVisible()
    expect(byPath('/auth/me').some(({ authorization }) => authorization === 'Bearer admin')).toBe(
      true
    )
    expect(byPath('/auth/logout')).toHaveLength(1)
    await page
      .getByRole('navigation', { name: 'Administración' })
      .getByRole('link', { name: 'Cursos' })
      .click()
    await page.getByRole('link', { name: 'AI Engineering', exact: true }).click()
    const edit = page.getByRole('button', { name: 'Editar curso', exact: true })
    const name = page.getByLabel('Nombre del curso', { exact: true })
    const save = page.getByRole('button', { name: 'Guardar cambios' })
    await edit.click()
    await name.fill('Curso tras recuperar el acceso')
    renewal = 'unavailable'
    await save.click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(name).toHaveValue('Curso tras recuperar el acceso')
    expect(directory.courses[0].name).toBe('AI Engineering')
    expect(byPath('/auth/refresh')).toHaveLength(1)

    renewal = 'renewed'
    await save.click()
    await expect(edit).toBeVisible()
    await expect(page.getByRole('cell', { name: 'Aula 1', exact: true })).toBeVisible()
    expect(directory.courses[0].name).toBe('Curso tras recuperar el acceso')
    expect(
      byPath(coursePath)
        .filter(({ method }) => method === 'PATCH')
        .map(({ authorization }) => authorization)
    ).toEqual(['Bearer admin', 'Bearer admin', 'Bearer renewed'])

    await edit.click()
    await name.fill('Cambio con sesión vencida')
    renewal = 'rejected'
    await save.click()
    await expect(enter).toBeVisible()
    await expect(name).toHaveCount(0)
    expect(byPath('/auth/refresh')).toHaveLength(3)
    await expect(main.invoke('auth:me')).resolves.toBeNull()
    expect(directory.courses[0].name).toBe('Curso tras recuperar el acceso')
  } finally {
    main?.close()
    await stub.close()
  }
})

const nextClassUrl = `${nextClassPath}?time_zone=America%2FLos_Angeles`
const nextClass = {
  session_id: 'a4d126f3-52e2-44d9-a876-8a2728886d22',
  course_name: 'Taller de datos',
  date: '2027-09-07',
  starts_at: '21:05'
}
const refreshedStudentToken = 'test-student-access-refreshed'
const secondStudentToken = 'test-student-access-after-login'

test('opens the next scheduled class through main and preload in hidden Electron', async () => {
  test.skip(
    process.platform !== 'darwin',
    'The hidden Electron harness is available on macOS only.'
  )
  const stub = await startStub(({ url, authorization }) => {
    if (url === '/auth/login') return { status: 200, body: { accessToken: studentToken } }
    if (authorization !== `Bearer ${studentToken}`) return { status: 401, body: {} }
    if (url === '/auth/me') return { status: 200, body: connectedStudent }
    if (url === `${nextClassPath}?time_zone=Europe%2FMadrid`) {
      return { status: 200, body: { session: nextClass } }
    }
    return { status: 404, body: {} }
  })
  const originalUrl = process.env.ATEMPO_API_ROUTER_URL
  process.env.ATEMPO_API_ROUTER_URL = stub.url
  try {
    const app = await launchHiddenElectron(['--api-transport=http'])
    try {
      const window = await app.firstWindow()
      await window.getByLabel(es.login.form.email, { exact: true }).fill(connectedStudent.email)
      await window.getByLabel(es.login.form.password, { exact: true }).fill('auth0-test-password')
      await window.getByRole('button', { name: es.login.form.submit, exact: true }).click()
      await window.getByRole('button', { name: es.student.dashboard.actions.nextClass }).click()
      await expect(window).toHaveURL(/#\/student\/next-class$/)
      await expect(window.getByRole('heading', { name: nextClass.course_name })).toBeVisible()
      await window.getByRole('link', { name: es.common.back, exact: true }).click()
      await expect(window).toHaveURL(/#\/student\/dashboard$/)
      expect(stub.requests).toContainEqual({
        method: 'GET',
        url: `${nextClassPath}?time_zone=Europe%2FMadrid`,
        authorization: `Bearer ${studentToken}`,
        body: undefined
      })
    } finally {
      await app.close()
    }
  } finally {
    if (originalUrl === undefined) delete process.env.ATEMPO_API_ROUTER_URL
    else process.env.ATEMPO_API_ROUTER_URL = originalUrl
    await stub.close()
  }
})

test('opens the organization dashboard through main and preload in hidden Electron', async () => {
  test.skip(
    process.platform !== 'darwin',
    'The hidden Electron harness is available on macOS only.'
  )
  const adminEmail = 'admin-a@example.test'
  const adminToken = 'test-admin-access'
  const dashboardHttpUrl = '/organization/dashboard?time_zone=Europe%2FMadrid'
  const stub = await startStub(({ url, authorization }) => {
    if (url === '/auth/login') return { status: 200, body: { accessToken: adminToken } }
    if (authorization !== `Bearer ${adminToken}`) return { status: 401, body: {} }
    if (url === '/auth/me') {
      return {
        status: 200,
        body: {
          email: adminEmail,
          person: {
            id: 'person-org-neoland',
            organization_id: 'org-neoland',
            roles: ['organization_admin'],
            invitation_status: 'active'
          }
        }
      }
    }
    if (url === dashboardHttpUrl) return { status: 200, body: organizationExample }
    return { status: 404, body: {} }
  })
  const originalUrl = process.env.ATEMPO_API_ROUTER_URL
  process.env.ATEMPO_API_ROUTER_URL = stub.url
  try {
    const app = await launchHiddenElectron(['--api-transport=http'])
    try {
      const window = await app.firstWindow()
      await window.getByLabel(es.login.form.email, { exact: true }).fill(adminEmail)
      await window.getByLabel(es.login.form.password, { exact: true }).fill('auth0-test-password')
      await window.getByRole('button', { name: es.login.form.submit, exact: true }).click()
      await expect(window).toHaveURL(/#\/admin$/)
      await window.evaluate(() => {
        location.hash = '#/organization/dashboard'
      })
      await expect(
        window.getByRole('heading', { level: 1, name: es.organization.summary, exact: true })
      ).toBeVisible()
      await expect(
        window.getByRole('banner').getByText(organizationExample.organization)
      ).toBeVisible()
      expect(stub.requests).toContainEqual({
        method: 'GET',
        url: dashboardHttpUrl,
        authorization: `Bearer ${adminToken}`,
        body: undefined
      })
    } finally {
      await app.close()
    }
  } finally {
    if (originalUrl === undefined) delete process.env.ATEMPO_API_ROUTER_URL
    else process.env.ATEMPO_API_ROUTER_URL = originalUrl
    await stub.close()
  }
})

async function openNextClass(page: Page): Promise<void> {
  await page.getByRole('button', { name: en.student.dashboard.actions.nextClass }).click()
  await expect(page).toHaveURL(/#\/student\/next-class$/)
  await expect(
    page.getByRole('heading', { level: 1, name: en.student.dashboard.actions.nextClass })
  ).toBeVisible()
}

async function returnToStudentDashboard(page: Page): Promise<void> {
  await page.getByRole('link', { name: en.common.back, exact: true }).click()
  await expect(page).toHaveURL(/#\/student\/dashboard$/)
  await expect(
    page.getByRole('heading', { level: 1, name: en.student.dashboard.title })
  ).toBeVisible()
}

async function logInNextClassStudent(page: Page): Promise<void> {
  await page.getByLabel(en.login.form.email, { exact: true }).fill(connectedStudent.email)
  await page.getByLabel(en.login.form.password, { exact: true }).fill('auth0-test-password')
  await page.getByRole('button', { name: en.login.form.submit, exact: true }).click()
  await expect(page).toHaveURL(/#\/student\/dashboard$/)
}

async function openScheduledClassRenderer(
  page: Page,
  stub: Stub
): Promise<{
  accessToken: string | null
  refreshes: number
  completed: number
}> {
  const session = { accessToken: null as string | null, refreshes: 0, completed: 0 }
  let logins = 0
  await page.exposeFunction('startSessionForTest', () => {
    session.accessToken = logins++ === 0 ? studentToken : secondStudentToken
    return connectedStudent
  })
  await page.exposeFunction('endSessionForTest', () => {
    session.accessToken = null
  })
  await page.exposeFunction('requestRouterForTest', async (request: RouterRequest) => {
    expect(isContractRequest(request)).toBe(true)
    const { accessToken } = session
    const reply = await sendWithRefresh(stub.url, request, {
      accessToken,
      budget: 10_000,
      refresh: async () => {
        session.refreshes++
        return { kind: 'renewed', token: refreshedStudentToken }
      },
      signOut: () => {
        session.accessToken = null
        return true
      }
    })
    session.completed++
    return reply
  })
  await page.addInitScript(() => {
    Object.defineProperty(window, 'api', {
      value: {
        auth: {
          isConfigured: async () => true,
          me: async () => null,
          login: Reflect.get(window, 'startSessionForTest'),
          logout: Reflect.get(window, 'endSessionForTest')
        },
        router: { request: Reflect.get(window, 'requestRouterForTest') }
      }
    })
  })
  await openBuiltRenderer(page, 'en')
  await logInNextClassStudent(page)
  return session
}

test.describe('next scheduled class in the compiled student renderer', () => {
  test.use({ locale: 'en-US', timezoneId: 'America/Los_Angeles' })

  test('opens the next scheduled class and returns to the dashboard', async ({ page }) => {
    const reply = Promise.withResolvers<void>()
    const stub = await startStub(() => ({
      status: 200,
      body: { session: nextClass },
      waitFor: reply.promise
    }))
    try {
      await openScheduledClassRenderer(page, stub)
      await openNextClass(page)
      await expect(page.getByRole('status')).toBeVisible()
      reply.resolve()

      await expect(
        page.getByRole('heading', { level: 2, name: nextClass.course_name })
      ).toBeVisible()
      await expect(page.locator(`time[datetime="${nextClass.date}"]`)).toHaveText(
        'September 7, 2027'
      )
      await expect(page.locator(`time[datetime="${nextClass.starts_at}"]`)).toHaveText('9:05 PM')
      await expect(page.getByRole('status')).toHaveCount(0)
      await returnToStudentDashboard(page)
      expect(stub.requests).toEqual([
        {
          method: 'GET',
          url: nextClassUrl,
          authorization: `Bearer ${studentToken}`,
          body: undefined
        }
      ])
    } finally {
      reply.resolve()
      await stub.close()
    }
  })

  test('returns to the dashboard from the authenticated empty state', async ({ page }) => {
    const stub = await startStub(() => ({
      status: 200,
      body: { session: null, open_sessions: [nextClass] }
    }))
    try {
      await openScheduledClassRenderer(page, stub)
      await openNextClass(page)
      await expect(page.getByText(en.student.nextClass.empty)).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)
      await returnToStudentDashboard(page)
    } finally {
      await stub.close()
    }
  })

  for (const { cause, failure } of [
    {
      cause: 'a server error',
      failure: { status: 503, body: { code: 'POSTGRES_API_UNAVAILABLE' } }
    },
    {
      cause: 'an invalid response',
      failure: { status: 200, body: { session: { ...nextClass, starts_at: '25:05' } } }
    },
    { cause: 'a disconnected network request', failure: null }
  ]) {
    test(`shows a retryable error for ${cause}`, async ({ page }) => {
      let reply: StubReply | null = failure
      const stub = await startStub(() => reply)
      try {
        await openScheduledClassRenderer(page, stub)
        await openNextClass(page)
        await expect(page.getByRole('alert')).toBeVisible()
        await expect(page.getByText(en.student.nextClass.empty)).toHaveCount(0)

        reply = { status: 200, body: { session: nextClass } }
        await page.getByRole('button', { name: en.student.nextClass.retry }).click()
        await expect(page.getByRole('heading', { name: nextClass.course_name })).toBeVisible()
        await expect(page.getByRole('alert')).toHaveCount(0)
        expect(stub.requests.map(({ url }) => url)).toEqual([nextClassUrl, nextClassUrl])
      } finally {
        await stub.close()
      }
    })
  }

  for (const switchSession of [false, true]) {
    test(`discards a late next class response after ${switchSession ? 'switching sessions' : 'leaving'}`, async ({
      page
    }) => {
      const releaseFirst = Promise.withResolvers<void>()
      const releaseSecond = Promise.withResolvers<void>()
      const oldClass = { ...nextClass, course_name: 'Clase anterior' }
      let firstRequest = true
      const stub = await startStub(() => {
        if (firstRequest) {
          firstRequest = false
          return { status: 200, body: { session: oldClass }, waitFor: releaseFirst.promise }
        }
        return { status: 200, body: { session: nextClass }, waitFor: releaseSecond.promise }
      })
      try {
        const session = await openScheduledClassRenderer(page, stub)
        await openNextClass(page)
        await expect.poll(() => stub.requests.length).toBe(1)

        if (switchSession) {
          await page.getByRole('button', { name: en.common.logOut }).click()
          await logInNextClassStudent(page)
        } else {
          await returnToStudentDashboard(page)
        }
        await openNextClass(page)
        await expect.poll(() => stub.requests.length).toBe(2)

        releaseFirst.resolve()
        await expect.poll(() => session.completed).toBe(1)
        await expect(page.getByRole('status')).toBeVisible()
        await expect(page.getByRole('heading', { name: oldClass.course_name })).toHaveCount(0)

        releaseSecond.resolve()
        await expect(page.getByRole('heading', { name: nextClass.course_name })).toBeVisible()
        expect(stub.requests.map(({ authorization }) => authorization)).toEqual([
          `Bearer ${studentToken}`,
          `Bearer ${switchSession ? secondStudentToken : studentToken}`
        ])
      } finally {
        releaseFirst.resolve()
        releaseSecond.resolve()
        await stub.close()
      }
    })
  }

  test('returns to login after the next class request remains unauthorized', async ({ page }) => {
    const reply = Promise.withResolvers<void>()
    const stub = await startStub(() => ({
      status: 401,
      body: { code: 'INVALID_TOKEN' },
      waitFor: reply.promise
    }))
    try {
      const session = await openScheduledClassRenderer(page, stub)
      await openNextClass(page)
      reply.resolve()
      await expect(page).toHaveURL(/#\/$/)
      await expect(
        page.getByRole('button', { name: en.login.form.submit, exact: true })
      ).toBeVisible()
      expect(session.refreshes).toBe(1)
      expect(session.accessToken).toBeNull()
      expect(stub.requests.map(({ url, authorization }) => [url, authorization])).toEqual([
        [nextClassUrl, `Bearer ${studentToken}`],
        [nextClassUrl, `Bearer ${refreshedStudentToken}`]
      ])
      await page.evaluate(() => {
        location.hash = '#/student/next-class'
      })
      await expect(page.getByRole('heading', { name: en.student.noSession.title })).toBeVisible()
      expect(stub.requests).toHaveLength(2)
    } finally {
      reply.resolve()
      await stub.close()
    }
  })
})

test('the compiled student renderer renders both stored timestamp formats and recovers from invalid attendance timestamps', async ({
  page
}) => {
  let history: StubReply = { status: 200, body: [], delay: 500 }
  const stub = await startStub(({ url, authorization }) =>
    url === studentHistoryPath && authorization === `Bearer ${studentToken}`
      ? history
      : { status: 401, body: {} }
  )
  try {
    await page.exposeFunction('requestRouterForTest', (request: RouterRequest) => {
      expect(isContractRequest(request)).toBe(true)
      return sendRouterRequest(stub.url, studentToken, request, 10_000)
    })
    await page.addInitScript((user) => {
      Object.defineProperty(window, 'api', {
        value: {
          auth: {
            isConfigured: async () => true,
            me: async () => null,
            login: async () => user,
            logout: async () => {}
          },
          router: {
            request: (request: RouterRequest) =>
              Reflect.get(window, 'requestRouterForTest')(request)
          }
        }
      })
    }, connectedStudent)
    await openBuiltRenderer(page)
    await exerciseStudentHistory(page, (reply) => {
      history = reply
    })
    expect(stub.requests.map(({ url }) => url)).toEqual(
      Array(historyReadCount).fill(studentHistoryPath)
    )
  } finally {
    await stub.close()
  }
})

test('the compiled student renderer keeps the isolated reader and history', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'api', { value: { auth: { isConfigured: async () => false } } })
  })
  await openBuiltRenderer(page)
  await page.getByLabel('Correo', { exact: true }).fill(exampleStudent.email)
  await page.getByLabel('Contraseña', { exact: true }).fill(exampleStudent.password)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.getByRole('button', { name: 'Registrar asistencia', exact: true }).click()
  await page.getByRole('button', { name: 'Escanear', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Llegar a las 08:58' }).click()
  await expect(page.getByRole('status')).toHaveText('Presente · 08:58')
  await page.getByRole('link', { name: 'Volver', exact: true }).click()
  await page.getByRole('button', { name: 'Resumen de asistencia', exact: true }).click()
  await expect(page.locator('ul.list li').first()).toContainText(/11 nov.*08:58.*Presente/)
})

test('the compiled student renderer opens the standalone next class and the notice form without calling the router', async ({
  page
}) => {
  let routerRequests = 0
  await page.exposeFunction('requestRouterForTest', () => {
    routerRequests++
  })
  await page.addInitScript(() => {
    Object.defineProperty(window, 'api', {
      value: {
        auth: { isConfigured: async () => false },
        router: { request: Reflect.get(window, 'requestRouterForTest') }
      }
    })
  })
  await openBuiltRenderer(page)
  await page.getByLabel(es.login.form.email, { exact: true }).fill(exampleStudent.email)
  await page.getByLabel(es.login.form.password, { exact: true }).fill(exampleStudent.password)
  await page.getByRole('button', { name: es.login.form.submit, exact: true }).click()
  await expect(page).toHaveURL(/#\/student\/dashboard$/)
  await page.getByRole('button', { name: es.student.dashboard.actions.nextClass }).click()
  await expect(page).toHaveURL(/#\/student\/next-class$/)
  await expect(page.getByText(es.student.nextClass.empty)).toBeVisible()
  await page.getByRole('link', { name: es.common.back, exact: true }).click()
  await expect(page).toHaveURL(/#\/student\/dashboard$/)
  await page.getByRole('button', { name: /Avisar de retrasos/ }).click()
  await expect(page).toHaveURL(/#\/student\/notice$/)
  await expect(page.getByRole('heading', { level: 1, name: es.student.notice.title })).toBeVisible()
  expect(routerRequests).toBe(0)
})

test('the compiled student renderer requires a student profile on a direct next class route', async ({
  page
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'api', { value: { auth: { isConfigured: async () => false } } })
  })
  await openBuiltRenderer(page)
  await page.getByLabel(es.login.form.email, { exact: true }).fill(teacherDemoAccount.email)
  await page.getByLabel(es.login.form.password, { exact: true }).fill(teacherDemoAccount.password)
  await page.getByRole('button', { name: es.login.form.submit, exact: true }).click()
  await expect(page).toHaveURL(/#\/teacher\/panel$/)
  await page.evaluate(() => {
    location.hash = '#/student/next-class'
  })
  await expect(page.getByRole('heading', { name: es.student.noSession.title })).toBeVisible()
  await page.getByRole('link', { name: es.student.noSession.goToLogin }).click()
  await expect(page).toHaveURL(/#\/$/)
})

test('turns a contract error body into an ApiError', async () => {
  const stub = await startStub(() => ({
    status: 400,
    body: {
      statusCode: 400,
      error: 'Bad Request',
      code: 'VALIDATION_FAILED',
      message: 'La petición no es válida.',
      details: [{ field: 'reason', message: 'El motivo tiene que ser texto.' }]
    }
  }))
  try {
    await expect(
      createHttpTransport(throughMain(stub.url)).correctAttendance('s1', 'student-ada', {
        status: 'present',
        reason: ''
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      details: [{ field: 'reason', message: 'El motivo tiene que ser texto.' }]
    })
  } finally {
    await stub.close()
  }
})

test('falls back to a code by status when the body has none', async () => {
  const stub = await startStub(() => ({
    status: 404,
    body: { statusCode: 404, message: 'Cannot GET /sessions', error: 'Not Found' }
  }))
  try {
    await expect(
      createHttpTransport(throughMain(stub.url)).listSessions('2026-11-23')
    ).rejects.toMatchObject({ statusCode: 404, code: 'INTERNAL_ERROR' })
  } finally {
    await stub.close()
  }
})

test('reports a server that does not answer as NETWORK_ERROR', async () => {
  const stub = await startStub(() => ({ status: 200, body: {} }))
  await stub.close()
  await expect(
    createHttpTransport(throughMain(stub.url)).listSessions('2026-11-23')
  ).rejects.toMatchObject({ statusCode: 0, code: 'NETWORK_ERROR' })
})

test('reports a slow server as NETWORK_TIMEOUT', async () => {
  const stub = await startStub(() => ({ status: 200, body: [], delay: 500 }))
  try {
    await expect(
      createHttpTransport(throughMain(stub.url, null, 100)).listSessions('2026-11-23')
    ).rejects.toMatchObject({ statusCode: 0, code: 'NETWORK_TIMEOUT' })
  } finally {
    await stub.close()
  }
})

test('selects two sessions on one day and discards a late attendance response', async ({
  page
}) => {
  const today = localDay()
  const tomorrow = localDay(new Date(Date.now() + 24 * 60 * 60 * 1000))
  const first = {
    ...sampleSession(today),
    id: 'ab1637ce-74a0-4511-b022-6a774edcaff0',
    courseName: 'Álgebra',
    room: 'Aula A',
    state: 'open'
  }
  const second = {
    ...first,
    id: 'f5cab327-8046-4e31-b389-f733ecc7c910',
    courseId: 'physics-course',
    courseName: 'Física',
    room: 'Laboratorio',
    state: 'scheduled'
  }
  const future = {
    ...sampleSession(tomorrow),
    id: 'e2b9c9b2-3371-4abd-a3b6-a16adf0cc47c',
    courseId: 'future-course',
    courseName: 'Seminario',
    room: 'Aula B'
  }
  const firstStarted = Promise.withResolvers<void>()
  const releaseFirst = Promise.withResolvers<void>()
  const firstReturned = Promise.withResolvers<void>()
  const calls: RouterRequest[] = []
  const response = (body: unknown): RouterResponse => ({
    kind: 'response',
    status: 200,
    statusText: '',
    body
  })
  const record = (studentId: string, name: string): AttendanceRecord => ({
    studentId,
    name,
    status: 'pending',
    checkedInAt: null,
    updatedBy: null,
    updatedAt: null,
    reason: null
  })
  await page.exposeFunction('requestAttendanceForTest', async (request: RouterRequest) => {
    calls.push(request)
    if (request.path === '/sessions') return response([first, second, future])
    if (request.path === `/sessions/${first.id}/attendances`) {
      firstStarted.resolve()
      await releaseFirst.promise
      firstReturned.resolve()
      return response([record('alumna-a', 'María en Álgebra')])
    }
    if (request.path === `/courses/${second.courseId}/students`)
      return response([{ studentId: 'alumna-b', name: 'Paloma en Física' }])
    if (request.method === 'POST' && request.path === `/sessions/${second.id}/open`)
      return response({ ...second, state: 'open' })
    if (request.path === `/sessions/${second.id}/attendances`)
      return response([record('alumna-b', 'Paloma en Física')])
    if (request.path.endsWith('/check-in-code'))
      return response({
        code: request.path.includes(second.id) ? '314159' : '721904',
        expiresAt: new Date(Date.now() + 30_000).toISOString()
      })
    return response(
      [first, second, future].find(({ id }) => request.path === `/sessions/${id}`) ?? []
    )
  })
  await page.addInitScript((teacher) => {
    Object.defineProperty(window, 'api', {
      value: {
        auth: {
          isConfigured: async () => true,
          me: async () => teacher,
          login: async () => teacher,
          logout: async () => {}
        },
        router: { request: Reflect.get(window, 'requestAttendanceForTest') }
      }
    })
  }, teacherIdentity)

  try {
    await openBuiltRenderer(page, 'es', '?apiTransport=http', '#/teacher/panel')
    await firstStarted.promise
    await page
      .getByRole('combobox', { name: es.panel.sessions.course, exact: true })
      .selectOption(second.id)
    await expect(page.getByRole('heading', { name: 'Física' })).toBeVisible()
    await expect(page.locator('summary').filter({ hasText: 'Nuria López' })).toBeVisible()
    await expect(page.getByText(/Laboratorio/).last()).toBeVisible()
    await expect(page.getByText('Paloma en Física')).toBeVisible()
    await page.getByRole('button', { name: es.panel.today.openList }).click()
    await expect(page.getByText('314159', { exact: true })).toBeVisible()
    releaseFirst.resolve()
    await firstReturned.promise
    await expect(page.getByText('María en Álgebra')).toHaveCount(0)
    await expect(page.getByText('721904', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: es.panel.today.simulateArrival })).toHaveCount(0)

    await page
      .getByRole('combobox', { name: es.panel.sessions.date, exact: true })
      .selectOption(tomorrow)
    await expect(page.getByRole('heading', { name: 'Seminario' })).toBeVisible()
    await expect(page.getByText(es.panel.sessions.noStudents)).toBeVisible()
    await expect(page.getByText('Paloma en Física')).toHaveCount(0)
    expect(calls).toContainEqual({ method: 'POST', path: `/sessions/${second.id}/open` })
    expect(calls.some(({ path }) => path === `/sessions/${second.id}/check-in-code`)).toBe(true)
    const qr = new URL(checkInUrlFor('https://student.example.test', '314159', second.id))
    expect(qr.pathname).toBe('/student/check-in')
    expect(Object.fromEntries(qr.searchParams)).toEqual({ code: '314159', session_id: second.id })
  } finally {
    releaseFirst.resolve()
  }
})

test('runs the Today tab through main with --api-transport=http', async () => {
  const session = sampleSession(localDay())
  const students = sampleStudents()
  const pending = students.map((student) => ({
    studentId: student.studentId,
    name: student.name,
    status: 'pending',
    checkedInAt: null,
    updatedBy: null,
    updatedAt: null,
    reason: null
  }))
  const stub = await startStub((request) => {
    const path = request.url.split('?')[0]
    if (path === '/auth/login') return { status: 200, body: { accessToken: 'teacher-token' } }
    if (path === '/auth/me') return { status: 200, body: teacherIdentity }
    if (path === '/sessions') return { status: 200, body: [session] }
    if (path === `/sessions/${session.id}`) return { status: 200, body: session }
    if (path === `/sessions/${session.id}/attendances`) return { status: 200, body: pending }
    if (path === `/courses/${session.courseId}/students`) return { status: 200, body: students }
    if (path === '/courses/course-ai-engineering/notices') return { status: 200, body: [] }
    return {
      status: 503,
      body: {
        statusCode: 503,
        error: 'Service Unavailable',
        code: 'SERVICE_UNAVAILABLE',
        message: 'El servicio no está disponible.'
      }
    }
  })
  const originalUrl = process.env.ATEMPO_API_ROUTER_URL
  process.env.ATEMPO_API_ROUTER_URL = stub.url
  const app = await launchHiddenElectron(['--api-transport=http'])
  try {
    const window = await app.firstWindow()
    await expect(window.getByRole('button', { name: 'Entrar' })).toBeVisible()
    await logInTeacher(window)
    await expect(window.getByRole('heading', { level: 1, name: 'Hoy' })).toBeVisible()
    await expect(window.getByText('Diego Molero', { exact: true })).toBeVisible()
    await window.getByRole('button', { name: 'Abrir lista', exact: true }).click()
    await expect(window.getByRole('alert')).toBeVisible()
    expect(stub.requests.map((request) => `${request.method} ${request.url}`)).toContain(
      `POST /sessions/${session.id}/open`
    )
  } finally {
    await app.close()
    await stub.close()
    if (originalUrl === undefined) delete process.env.ATEMPO_API_ROUTER_URL
    else process.env.ATEMPO_API_ROUTER_URL = originalUrl
  }
})

test('connected panel hides Sesiones and keeps the Dashboard selector and actions', async () => {
  const session = sampleSession(localDay())
  const students = sampleStudents()
  const stub = await startStub((request) => {
    const path = request.url.split('?')[0]
    if (path === '/auth/login') return { status: 200, body: { accessToken: 'teacher-token' } }
    if (path === '/auth/me') return { status: 200, body: teacherIdentity }
    if (path === '/sessions') return { status: 200, body: [session] }
    if (path === `/sessions/${session.id}`) return { status: 200, body: session }
    if (path === `/sessions/${session.id}/attendances`) return { status: 200, body: [] }
    if (path === `/courses/${session.courseId}/students`) return { status: 200, body: students }
    if (path === '/courses/course-ai-engineering/notices') return { status: 200, body: [] }
    return { status: 503, body: { statusCode: 503, error: 'Service Unavailable', code: 'SERVICE_UNAVAILABLE', message: 'El servicio no está disponible.' } }
  })
  const originalUrl = process.env.ATEMPO_API_ROUTER_URL
  process.env.ATEMPO_API_ROUTER_URL = stub.url
  const app = await launchHiddenElectron(['--api-transport=http'])
  try {
    const window = await app.firstWindow()
    await expect(window.getByRole('button', { name: 'Entrar' })).toBeVisible()
    await logInTeacher(window)
    await expect(window.getByRole('heading', { level: 1, name: 'Hoy' })).toBeVisible()
    const sections = window.getByRole('navigation', { name: es.panel.nav.sections })
    await expect(sections.getByRole('button', { name: 'Dashboard', exact: true })).toBeVisible()
    await expect(sections.getByRole('button', { name: 'Sesiones', exact: true })).toHaveCount(0)
    await expect(window.getByRole('combobox', { name: es.panel.sessions.course, exact: true })).toBeVisible()
    await expect(window.getByRole('combobox', { name: es.panel.sessions.date, exact: true })).toBeVisible()
    await expect(window.getByRole('button', { name: es.panel.today.openList, exact: true })).toBeVisible()
  } finally {
    await app.close()
    await stub.close()
    if (originalUrl === undefined) delete process.env.ATEMPO_API_ROUTER_URL
    else process.env.ATEMPO_API_ROUTER_URL = originalUrl
  }
})

test('the open list shows a student arrival registered on the router without reloading', async () => {
  const session = { ...sampleSession(localDay()), state: 'open' }
  const students = sampleStudents()
  const records = students.map((student) => ({
    studentId: student.studentId,
    name: student.name,
    status: 'pending',
    checkedInAt: null,
    updatedBy: null,
    updatedAt: null,
    reason: null
  }))
  const arrived = { ...records[0], status: 'present', updatedBy: records[0].studentId }
  let attendanceReads = 0
  const stub = await startStub((request) => {
    const path = request.url.split('?')[0]
    if (path === '/auth/login') return { status: 200, body: { accessToken: 'teacher-token' } }
    if (path === '/auth/me') return { status: 200, body: teacherIdentity }
    if (path === '/sessions') return { status: 200, body: [session] }
    if (path === `/sessions/${session.id}`) return { status: 200, body: session }
    if (path === `/sessions/${session.id}/check-in-code`) {
      return {
        status: 200,
        body: { code: '123456', expiresAt: new Date(Date.now() + 30_000).toISOString() }
      }
    }
    if (path === `/sessions/${session.id}/attendances`) {
      attendanceReads += 1
      // A partir de la segunda lectura, el primer alumno ya registró su llegada con el QR.
      if (attendanceReads === 1) return { status: 200, body: records }
      return {
        status: 200,
        body: [{ ...arrived, checkedInAt: `${localDay()}T09:04:00+01:00` }, ...records.slice(1)]
      }
    }
    if (path === `/courses/${session.courseId}/students`) return { status: 200, body: students }
    if (path === '/courses/course-ai-engineering/notices') return { status: 200, body: [] }
    return { status: 404, body: { statusCode: 404, code: 'NOT_FOUND', message: path } }
  })
  const originalUrl = process.env.ATEMPO_API_ROUTER_URL
  process.env.ATEMPO_API_ROUTER_URL = stub.url
  const app = await launchHiddenElectron(['--api-transport=http'])
  try {
    const window = await app.firstWindow()
    await expect(window.getByRole('button', { name: 'Entrar' })).toBeVisible()
    await logInTeacher(window)
    await expect(window.getByRole('heading', { level: 1, name: 'Hoy' })).toBeVisible()
    const firstRow = window.getByText(records[0].name, { exact: true })
    await expect(firstRow).toBeVisible()
    await expect(window.getByText('09:04', { exact: true })).toBeVisible({ timeout: 10_000 })
    expect(attendanceReads).toBeGreaterThan(1)
  } finally {
    await app.close()
    await stub.close()
    if (originalUrl === undefined) delete process.env.ATEMPO_API_ROUTER_URL
    else process.env.ATEMPO_API_ROUTER_URL = originalUrl
  }
})

test('refreshes the token once after a 401 and retries the request', async () => {
  const stub = await startStub((request) =>
    request.authorization === 'Bearer fresh'
      ? { status: 200, body: [] }
      : { status: 401, body: { code: 'UNAUTHENTICATED' } }
  )
  let signedOut = 0
  try {
    const response = await sendWithRefresh(
      stub.url,
      { method: 'GET', path: '/sessions?date=2026-11-24' },
      {
        accessToken: 'stale',
        budget: 5_000,
        refresh: async () => ({ kind: 'renewed', token: 'fresh' }),
        signOut: () => {
          signedOut++
          return true
        }
      }
    )
    expect(response).toMatchObject({ kind: 'response', status: 200 })
    expect(stub.requests.map((request) => request.authorization)).toEqual([
      'Bearer stale',
      'Bearer fresh'
    ])
    expect(signedOut).toBe(0)
  } finally {
    await stub.close()
  }
})

test('signs out only when renewal is rejected or the renewed token is rejected', async () => {
  const stub = await startStub(() => ({ status: 401, body: { code: 'UNAUTHENTICATED' } }))
  const rejectedTokens: (string | null)[] = []
  const signOut = (token: string | null): boolean => {
    rejectedTokens.push(token)
    return true
  }
  const request = { method: 'GET' as const, path: '/organizations/org-neoland' }
  const options = { accessToken: 'stale', budget: 5_000, signOut }
  try {
    const unavailable = await sendWithRefresh(stub.url, request, {
      ...options,
      refresh: async () => ({ kind: 'no-response', reason: 'network' })
    })
    expect(unavailable).toEqual({ kind: 'no-response', reason: 'network' })
    expect(rejectedTokens).toEqual([])
    expect(stub.requests).toHaveLength(1)

    const failedRefresh = await sendWithRefresh(stub.url, request, {
      ...options,
      refresh: async () => ({ kind: 'rejected' })
    })
    expect(failedRefresh).toMatchObject({ status: 401 })
    const rejectedRetry = await sendWithRefresh(stub.url, request, {
      ...options,
      refresh: async () => ({ kind: 'renewed', token: 'fresh' })
    })
    expect(rejectedRetry).toMatchObject({ status: 401 })
    expect(rejectedTokens).toEqual(['stale', 'fresh'])
    expect(stub.requests.map(({ authorization }) => authorization)).toEqual([
      'Bearer stale',
      'Bearer stale',
      'Bearer stale',
      'Bearer fresh'
    ])
  } finally {
    await stub.close()
  }
})

test('keeps the whole exchange inside the budget', async () => {
  const stub = await startStub(() => ({ status: 200, body: [], delay: 500 }))
  try {
    const response = await sendWithRefresh(
      stub.url,
      { method: 'GET', path: '/sessions?date=2026-11-24' },
      {
        accessToken: null,
        budget: 100,
        refresh: async () => ({ kind: 'rejected' }),
        signOut: () => true
      }
    )
    expect(response).toEqual({ kind: 'no-response', reason: 'timeout' })
  } finally {
    await stub.close()
  }
})
