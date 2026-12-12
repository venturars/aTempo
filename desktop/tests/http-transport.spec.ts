import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { launchHiddenElectron } from './helpers/electron'
import {
  belongsToAdminOrganization,
  isAdminRequest,
  isContractRequest,
  sendRouterRequest,
  sendWithRefresh
} from '../src/main/routerRequest'
import type { RouterRequest } from '../src/preload/router'
import { createHttpTransport, type SendToRouter } from '../src/renderer/src/api/httpTransport'
import { localDay } from '../src/renderer/src/api/isoTime'
import { sampleSession, sampleStudents } from '../src/renderer/src/api/fixtures'
import { exampleStudent } from '../src/renderer/src/student/studentExample'
import { invalidAttendanceTimestamps, mixedTimestampHistory } from './studentHistoryTestData'

type Request = { method: string; url: string; authorization: string | null; body: unknown }
type Handler = (request: Request) => { status: number; body: unknown; delay?: number }

type Stub = { url: string; requests: Request[]; close: () => Promise<void> }

async function startStub(handle: Handler): Promise<Stub> {
  const requests: Request[] = []
  const server: Server = createServer((incoming: IncomingMessage, outgoing: ServerResponse) => {
    let raw = ''
    incoming.on('data', (chunk) => {
      raw += chunk
    })
    incoming.on('end', () => {
      const request = {
        method: incoming.method ?? '',
        url: incoming.url ?? '',
        authorization: incoming.headers.authorization ?? null,
        body: raw === '' ? undefined : JSON.parse(raw)
      }
      requests.push(request)
      const { status, body, delay = 0 } = handle(request)
      setTimeout(() => {
        if (outgoing.destroyed) return
        outgoing.writeHead(status, { 'Content-Type': 'application/json' })
        outgoing.end(JSON.stringify(body))
      }, delay)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  }
}

function throughMain(url: string, token: string | null = null, timeout = 10_000): SendToRouter {
  return (request) => sendRouterRequest(url, token, request, timeout)
}

test('sends each operation to its contract route with the access token', async () => {
  const stub = await startStub(() => ({ status: 200, body: {} }))
  try {
    const client = createHttpTransport(throughMain(stub.url, 'token-123'))
    await client.listSessions('2026-11-23')
    await client.getSession('session 1')
    await client.listAttendances('s1')
    await client.openSession('s1')
    await client.closeSession('s1')
    await client.getCheckInCode('s1')
    await client.correctAttendance('s1', 'student-ada', { status: 'late', reason: 'Bus' })
    await client.listCourseStudents('course-ai')
    expect(stub.requests.map(({ method, url, body }) => ({ method, url, body }))).toEqual([
      { method: 'GET', url: '/sessions?date=2026-11-23', body: undefined },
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
  expect(isContractRequest({ method: 'GET', path: '/sessions?date=2026-11-23' })).toBe(true)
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
})

const studentHistoryPath = '/students/me/attendances'
const studentToken = 'test-student-access'
const historyReadCount = 5 + invalidAttendanceTimestamps.length * 2

async function exerciseStudentHistory(
  page: Page,
  setHistory: (reply: ReturnType<Handler>) => void
): Promise<void> {
  await page.getByLabel('Correo', { exact: true }).fill(exampleStudent.email)
  await page.getByLabel('Contraseña', { exact: true }).fill('auth0-test-password')
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page).toHaveURL(/#\/student\/dashboard$/)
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
  let history: ReturnType<Handler> = { status: 200, body: [], delay: 500 }
  const stub = await startStub(({ url, authorization }) => {
    if (url === '/auth/login') {
      return {
        status: 200,
        body: { accessToken: studentToken, refreshToken: 'test-student-refresh' }
      }
    }
    if (url === '/auth/me' && authorization === `Bearer ${studentToken}`) {
      return { status: 200, body: { email: exampleStudent.email } }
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

async function openBuiltRenderer(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('atempo-lang', 'es'))
  await page.route('http://desktop.test/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/')
      return route.fulfill({ path: resolve(__dirname, '../out/renderer/index.html') })
    if (/^\/assets\/[^/]+$/.test(path)) {
      return route.fulfill({ path: resolve(__dirname, '../out/renderer', `.${path}`) })
    }
    return route.abort()
  })
  await page.goto('http://desktop.test/#/')
}

test('the compiled student renderer renders both stored timestamp formats and recovers from invalid attendance timestamps', async ({
  page
}) => {
  let history: ReturnType<Handler> = { status: 200, body: [], delay: 500 }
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
    await page.addInitScript((email) => {
      Object.defineProperty(window, 'api', {
        value: {
          auth: {
            isConfigured: async () => true,
            me: async () => null,
            login: async () => ({ email }),
            logout: async () => {}
          },
          router: {
            request: (request: RouterRequest) =>
              Reflect.get(window, 'requestRouterForTest')(request)
          }
        }
      })
    }, exampleStudent.email)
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
    if (path === '/sessions') return { status: 200, body: [session] }
    if (path === `/sessions/${session.id}`) return { status: 200, body: session }
    if (path === `/sessions/${session.id}/attendances`) return { status: 200, body: pending }
    if (path === `/courses/${session.courseId}/students`) return { status: 200, body: students }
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
    await window.evaluate(() => {
      globalThis.location.hash = '#/teacher/panel'
    })
    await expect(window.getByRole('heading', { level: 1, name: 'Hoy' })).toBeVisible()
    await expect(window.getByRole('button', { name: 'Diego Molero', exact: true })).toBeVisible()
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
    return { status: 404, body: { statusCode: 404, code: 'NOT_FOUND', message: path } }
  })
  const originalUrl = process.env.ATEMPO_API_ROUTER_URL
  process.env.ATEMPO_API_ROUTER_URL = stub.url
  const app = await launchHiddenElectron(['--api-transport=http'])
  try {
    const window = await app.firstWindow()
    await expect(window.getByRole('button', { name: 'Entrar' })).toBeVisible()
    await window.evaluate(() => {
      globalThis.location.hash = '#/teacher/panel'
    })
    await expect(window.getByRole('heading', { level: 1, name: 'Hoy' })).toBeVisible()
    const firstRow = window.getByRole('button', { name: records[0].name, exact: true })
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
        refresh: async () => 'fresh',
        signOut: () => {
          signedOut++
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

test('signs out when the refresh fails or the retry is still rejected', async () => {
  const stub = await startStub(() => ({ status: 401, body: { code: 'UNAUTHENTICATED' } }))
  let signedOut = 0
  const signOut = (): void => {
    signedOut++
  }
  const request = { method: 'GET' as const, path: '/sessions?date=2026-11-24' }
  try {
    const failedRefresh = await sendWithRefresh(stub.url, request, {
      accessToken: 'stale',
      budget: 5_000,
      refresh: async () => null,
      signOut
    })
    expect(failedRefresh).toMatchObject({ status: 401 })
    const rejectedRetry = await sendWithRefresh(stub.url, request, {
      accessToken: 'stale',
      budget: 5_000,
      refresh: async () => 'fresh',
      signOut
    })
    expect(rejectedRetry).toMatchObject({ status: 401 })
    expect(signedOut).toBe(2)
    expect(stub.requests).toHaveLength(3)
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
      { accessToken: null, budget: 100, refresh: async () => null, signOut: () => {} }
    )
    expect(response).toEqual({ kind: 'no-response', reason: 'timeout' })
  } finally {
    await stub.close()
  }
})
