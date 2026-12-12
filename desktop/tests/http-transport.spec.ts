import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { launchHiddenElectron } from './helpers/electron'
import { isContractRequest, sendRouterRequest, sendWithRefresh } from '../src/main/routerRequest'
import type { RouterRequest } from '../src/preload/router'
import { createHttpTransport, type SendToRouter } from '../src/renderer/src/api/httpTransport'
import { localDay } from '../src/renderer/src/api/isoTime'
import { sampleSession, sampleStudents } from '../src/renderer/src/api/fixtures'
import { exampleStudent } from '../src/renderer/src/student/studentExample'
import { teacherDemoAccount } from '../src/renderer/src/login/teacherDemoAccount'
import en from '../src/renderer/src/locales/en.json'
import es from '../src/renderer/src/locales/es.json'
import { invalidAttendanceTimestamps, mixedTimestampHistory } from './studentHistoryTestData'

type Request = { method: string; url: string; authorization: string | null; body: unknown }
type StubReply = {
  status: number
  body: unknown
  delay?: number
  waitFor?: Promise<void>
}
type Handler = (request: Request) => StubReply | null

type Stub = { url: string; requests: Request[]; close: () => Promise<void> }
const nextClassPath = '/students/me/next-scheduled-session'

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
      const reply = handle(request)
      if (reply === null) {
        outgoing.destroy()
        return
      }
      const { status, body, delay = 0, waitFor } = reply
      const send = (): void => {
        if (outgoing.destroyed) return
        outgoing.writeHead(status, { 'Content-Type': 'application/json' })
        outgoing.end(JSON.stringify(body))
      }
      if (waitFor) void waitFor.then(send)
      else setTimeout(send, delay)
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
})

const studentHistoryPath = '/students/me/attendances'
const studentToken = 'test-student-access'
const historyReadCount = 5 + invalidAttendanceTimestamps.length * 2

async function exerciseStudentHistory(
  page: Page,
  setHistory: (reply: StubReply) => void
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
  let history: StubReply = { status: 200, body: [], delay: 500 }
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

async function openBuiltRenderer(page: Page, language: 'es' | 'en' = 'es'): Promise<void> {
  await page.addInitScript((lang) => localStorage.setItem('atempo-lang', lang), language)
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

const nextClassUrl = `${nextClassPath}?time_zone=America%2FLos_Angeles`
const nextClass = { course_name: 'Taller de datos', date: '2027-09-07', starts_at: '21:05' }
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
    if (url === '/auth/me') return { status: 200, body: { email: exampleStudent.email } }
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
      await window.getByLabel(es.login.form.email, { exact: true }).fill(exampleStudent.email)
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
  await page.getByLabel(en.login.form.email, { exact: true }).fill(exampleStudent.email)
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
    return { email: exampleStudent.email }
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
        return refreshedStudentToken
      },
      signOut: () => {
        session.accessToken = null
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
    const stub = await startStub(() => ({ status: 200, body: { session: null } }))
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

test('the compiled student renderer opens the standalone next class and keeps the notice action on the dashboard', async ({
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
  await expect(page).toHaveURL(/#\/student\/dashboard$/)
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
