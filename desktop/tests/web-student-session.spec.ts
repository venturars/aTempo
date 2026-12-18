import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
  type Route
} from '@playwright/test'
import { activeStudentPerson, studentHistoryHeaders } from './studentHistoryTestData'
import { createNoticeServer, mockStudentNotices } from './studentNoticeTestData'
import { openStudentClass } from './studentSession'

const adaPerson = activeStudentPerson('ada.lopez@clase.test', 'Ada', 'López')
const diegoPerson = activeStudentPerson('diego.molero@clase.test', 'Diego', 'Molero')
const ada = { email: adaPerson.email, profile: 'student', person: adaPerson }
const diego = { email: diegoPerson.email, profile: 'student', person: diegoPerson }
const studentMarks = {
  [ada.email]: [
    {
      sessionId: 'ada-class',
      date: '2026-11-11',
      checkedInAt: '2026-11-11T08:42:00+01:00',
      status: 'present'
    }
  ],
  [diego.email]: [
    {
      sessionId: 'diego-class',
      date: '2026-11-11',
      checkedInAt: '2026-11-11T09:13:00+01:00',
      status: 'late'
    }
  ]
}
const accessCookie = 'atempo_access'
const sessionCookie = (value: string): string =>
  `${accessCookie}=${value}; Path=/; HttpOnly; SameSite=Lax`
const signedOut = { status: 401, json: {} }

type FixtureOptions = {
  onRefresh?: (route: Route) => Promise<void>
  onLogout?: () => void
  onHistory?: (route: Route, email: string) => Promise<void>
  // Cuenta que ven los avisos. Por defecto, la de la sesión, como en el servidor.
  onNoticesEmail?: () => string
}

type SessionState = { expired: boolean; logoutFails: boolean }

async function mockSession(
  context: BrowserContext,
  options: FixtureOptions = {}
): Promise<SessionState> {
  const state = { expired: false, logoutFails: false }
  await context.route('**/api/students/me/next-scheduled-session?*', (route) =>
    route.fulfill({ json: { session: null, open_sessions: [] } })
  )
  await mockStudentNotices(context, createNoticeServer(), (route) => {
    if (options.onNoticesEmail) return options.onNoticesEmail()
    return readSession(route)?.email ?? ada.email
  })
  function token(route: Route): string | undefined {
    const cookie = route.request().headers().cookie ?? ''
    return new RegExp(`(?:^|;\\s*)${accessCookie}=([^;]+)`).exec(cookie)?.[1]
  }
  function readSession(route: Route): typeof ada | typeof diego | null {
    switch (token(route)) {
      case 'ada-initial':
        return state.expired ? null : ada
      case 'ada-renewed':
        return ada
      case 'diego':
        return diego
      default:
        return null
    }
  }
  await context.route(/\/api\/auth\/(login|me|refresh|logout)$/, async (route) => {
    switch (new URL(route.request().url()).pathname.split('/').pop()) {
      case 'login': {
        const { email } = route.request().postDataJSON()
        const session = email === diego.email ? diego : ada
        const access = session === diego ? 'diego' : 'ada-initial'
        return route.fulfill({ json: session, headers: { 'set-cookie': sessionCookie(access) } })
      }
      case 'logout':
        options.onLogout?.()
        if (state.logoutFails) return route.fulfill({ status: 503, json: {} })
        return route.fulfill({
          json: { success: true },
          headers: { 'set-cookie': `${sessionCookie('')}; Max-Age=0` }
        })
      case 'refresh':
        if (token(route) === 'ada-initial' && options.onRefresh) return options.onRefresh(route)
        return route.fulfill(signedOut)
      default: {
        const session = readSession(route)
        return route.fulfill(session === null ? signedOut : { json: session })
      }
    }
  })
  await context.route(/\/api\/students\/me\/attendances$/, async (route) => {
    const session = readSession(route)
    if (session === null) return route.fulfill(signedOut)
    if (options.onHistory) return options.onHistory(route, session.email)
    return fulfillHistory(route, session.email)
  })
  return state
}

function fulfillHistory(route: Route, email: string): Promise<void> {
  return route.fulfill({ json: studentMarks[email], headers: studentHistoryHeaders(email) })
}

function account(page: Page): Locator {
  return page.getByLabel('Cuenta', { exact: true })
}

function loginButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Entrar', exact: true })
}

async function signIn(page: Page, email: string): Promise<void> {
  await page.locator('#email').fill(email)
  const password = page.locator('#password')
  await password.fill('auth0-password')
  await password.press('Enter')
}

async function signOut(page: Page): Promise<void> {
  await account(page).click()
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
}

function rowAt(page: Page, time: string): Locator {
  return page.getByRole('cell', { name: time, exact: true })
}

async function openAdaInTwoTabs(page: Page, context: BrowserContext): Promise<Page> {
  await page.goto('/')
  await signIn(page, ada.email)
  await page.getByRole('link', { name: 'Resumen', exact: true }).click()
  await expect(rowAt(page, '08:42')).toBeVisible()
  const secondTab = await context.newPage()
  await secondTab.goto('/student/history')
  await expect(rowAt(secondTab, '08:42')).toBeVisible()
  return secondTab
}

for (const [label, body] of [
  ['missing email', { person: null }],
  ['unknown profile', { email: ada.email, person: null, profile: 'unknown' }],
  ['malformed profile', { email: ada.email, profile: 42, person: null }],
  ['numeric person', { email: ada.email, profile: 'student', person: 42 }],
  ['missing person', { email: ada.email, profile: 'student' }],
  ['incomplete person', { email: ada.email, profile: 'student', person: { roles: [] } }],
  ['empty email without profile', { email: '', person: null }],
  ['blank email without profile', { email: '  ', person: null }],
  ['invalid demo marker', { ...ada, demoStudent: false }]
] as const) {
  test(`rejects a successful session response with ${label} and recovers on retry`, async ({
    context,
    page
  }) => {
    await mockSession(context)
    await context.addCookies([
      { name: accessCookie, value: 'ada-initial', url: 'http://127.0.0.1:5193' }
    ])
    let valid = false
    await page.route(/\/api\/auth\/me$/, (route) => route.fulfill({ json: valid ? ada : body }))
    await page.goto('/')
    await expect(page.getByRole('alert')).toContainText(/comprobar la sesión/i)
    await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Avisar', exact: true })).toHaveCount(0)
    valid = true
    await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
    await expect(page).toHaveURL('/student/dashboard')
    await expect(account(page)).toBeVisible()
  })
}

test('reads valid sessions and the neutral identity without changing their meaning', async ({
  context,
  page
}) => {
  await mockSession(context)
  await page.goto('/')
  const person = {
    id: '84dbec52-b580-4790-9bb0-2235b9294a06',
    organization_id: '497f515e-7359-423a-bacb-d06037b8c2bd',
    email: ada.email,
    first_name: 'Ada',
    last_name: 'López',
    identification_document: '11223344C',
    birth_date: null,
    phone: null,
    roles: ['student'],
    invitation_status: 'active'
  }
  let body: object = { email: ada.email, person: null }
  await page.route(/\/api\/auth\/me$/, (route) => route.fulfill({ json: body }))
  const read = (): Promise<unknown> =>
    page.evaluate(async () => {
      const modulePath = '/src/auth/webSession.ts'
      const { readWebSession } = await import(modulePath)
      try {
        return await readWebSession({ refresh: false })
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) }
      }
    })
  expect(await read()).toEqual({ error: 'EMAIL_VERIFICATION_PENDING' })
  for (const session of [
    { email: ada.email, profile: 'admin', person: null },
    { email: ada.email, profile: 'teacher', person: null },
    ada,
    { email: ada.email, profile: 'student', person }
  ]) {
    body = session
    expect(await read()).toEqual(session)
  }
})

test('logout waits for active refresh across tabs', async ({ context, page }) => {
  const refreshStarted = Promise.withResolvers<void>()
  const releaseRefresh = Promise.withResolvers<void>()
  const requests: string[] = []
  let firstRefresh = true
  const state = await mockSession(context, {
    onRefresh: async (route) => {
      requests.push('refresh started')
      if (!firstRefresh) return route.fulfill(signedOut)
      firstRefresh = false
      refreshStarted.resolve()
      await releaseRefresh.promise
      requests.push('refresh sends cookie')
      await route.fulfill({ json: {}, headers: { 'set-cookie': sessionCookie('ada-renewed') } })
    },
    onLogout: () => {
      requests.push('logout received')
    }
  })
  const secondTab = await openAdaInTwoTabs(page, context)
  try {
    await page.getByRole('link', { name: 'aTempo', exact: true }).click()
    state.expired = true
    await page.getByRole('link', { name: 'Resumen', exact: true }).click()
    await refreshStarted.promise
    await signOut(secondTab)
    await account(secondTab).click()
    await expect(secondTab.getByRole('button', { name: /Cerrando sesión/ })).toBeDisabled()
    await account(secondTab).click()
    await secondTab.getByRole('link', { name: 'aTempo', exact: true }).click()
    const anotherRead = secondTab.waitForResponse(
      (response) =>
        response.url().endsWith('/api/students/me/attendances') && response.status() === 401
    )
    await secondTab.getByRole('link', { name: 'Resumen', exact: true }).click()
    await anotherRead
    const refreshFinished = page.waitForResponse(
      (response) => response.url().endsWith('/api/auth/refresh') && response.ok()
    )
    releaseRefresh.resolve()
    await refreshFinished
    await expect(loginButton(secondTab)).toBeVisible()
    expect.soft(requests).toEqual(['refresh started', 'refresh sends cookie', 'logout received'])
    const access = (await context.cookies()).find(({ name }) => name === accessCookie)?.value
    expect.soft(access, 'the access cookie must remain deleted after logout').toBeUndefined()
    for (const tab of [page, secondTab]) {
      await tab.reload()
      await expect.soft(loginButton(tab), 'reload must show the login in both tabs').toBeVisible()
    }
  } finally {
    releaseRefresh.resolve()
  }
})

test('failed logout preserves the session and can be retried', async ({ context, page }) => {
  const state = await mockSession(context)
  const secondTab = await openAdaInTwoTabs(page, context)
  state.logoutFails = true
  await signOut(page)
  await expect(page.getByRole('alert')).toContainText('No se pudo cerrar la sesión')
  await expect(rowAt(page, '08:42')).toBeVisible()
  await secondTab.reload()
  await expect(rowAt(secondTab, '08:42')).toBeVisible()

  state.logoutFails = false
  await signOut(page)
  await expect(loginButton(page)).toBeVisible()
  await expect(loginButton(secondTab)).toBeVisible()
})

test('history clears after logout in another tab', async ({ context, page }) => {
  const readStarted = Promise.withResolvers<void>()
  const releaseRead = Promise.withResolvers<void>()
  const readFinished = Promise.withResolvers<void>()
  let holdRead = false
  await mockSession(context, {
    onHistory: async (route, email) => {
      if (!holdRead || route.request().frame().page() !== page) return fulfillHistory(route, email)
      holdRead = false
      readStarted.resolve()
      try {
        await releaseRead.promise
        await fulfillHistory(route, email)
      } finally {
        readFinished.resolve()
      }
    }
  })
  const secondTab = await openAdaInTwoTabs(page, context)
  try {
    await page.getByRole('link', { name: 'aTempo', exact: true }).click()
    holdRead = true
    await page.getByRole('link', { name: 'Resumen', exact: true }).click()
    await readStarted.promise
    await signOut(secondTab)
    await expect(loginButton(secondTab)).toBeVisible()
    releaseRead.resolve()
    await readFinished.promise
    await page.bringToFront()
    await expect(loginButton(page)).toBeVisible()
    await expect(rowAt(page, '08:42')).toHaveCount(0)
  } finally {
    releaseRead.resolve()
  }
})

test('keeps the previous student hidden when cross-tab session verification fails', async ({
  context,
  page
}) => {
  let verificationUnavailable = false
  await mockSession(context, {
    onLogout: () => {
      verificationUnavailable = true
    }
  })
  await page.route(/\/api\/auth\/me$/, (route) =>
    verificationUnavailable ? route.fulfill({ status: 503, json: {} }) : route.fallback()
  )
  const secondTab = await openAdaInTwoTabs(page, context)
  await page.getByRole('link', { name: 'aTempo', exact: true }).click()
  const greeting = page.getByRole('heading', { level: 1 })
  await expect(greeting).toContainText('Ada')
  const failedVerification = page.waitForResponse(
    (response) => response.url().endsWith('/api/auth/me') && response.status() === 503
  )
  await signOut(secondTab)
  await expect(loginButton(secondTab)).toBeVisible()
  await failedVerification

  await expect(page.getByRole('alert')).toContainText(/comprobar la sesión/i)
  await expect(greeting).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Avisar', exact: true })).toHaveCount(0)
  await expect(account(page)).toHaveCount(0)
  await expect(loginButton(page)).toHaveCount(0)

  verificationUnavailable = false
  await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
  await expect(loginButton(page)).toBeVisible()
  await expect(page.getByText('Ada', { exact: true })).toHaveCount(0)
})

test('history checks identity on a successful response', async ({ context, page }) => {
  // Retiene las notificaciones para forzar la comprobación de identidad de la respuesta 200.
  await page.addInitScript(() => {
    window.addEventListener('storage', (event) => event.stopImmediatePropagation(), true)
    const NativeBroadcastChannel = window.BroadcastChannel
    window.BroadcastChannel = class extends NativeBroadcastChannel {
      constructor(name: string) {
        super(name)
        this.addEventListener('message', (event) => event.stopImmediatePropagation())
      }
    }
  })
  await context.addInitScript(
    (accounts) => {
      localStorage.setItem('atempo-student-accounts', JSON.stringify(accounts))
    },
    [
      { email: ada.email, name: 'Ada López' },
      { email: diego.email, name: 'Diego Molero' }
    ]
  )
  await mockSession(context)
  const secondTab = await openAdaInTwoTabs(page, context)
  await page.getByRole('link', { name: 'aTempo', exact: true }).click()
  await expect(account(page)).toHaveText('AL')
  await page.evaluate(() => {
    function detectForeignAttendance(): void {
      const avatar = document.querySelector('[aria-label="Cuenta"]')?.textContent?.trim()
      const hasDiegoMark = [...document.querySelectorAll('td')].some(
        (cell) => cell.textContent?.trim() === '09:13'
      )
      if (avatar === 'AL' && hasDiegoMark) {
        document.documentElement.dataset.foreignAttendanceShown = 'true'
      }
    }
    const observer = new MutationObserver(detectForeignAttendance)
    observer.observe(document.body, { childList: true, characterData: true, subtree: true })
  })
  await signOut(secondTab)
  await signIn(secondTab, diego.email)
  await expect(account(secondTab)).toHaveText('DM')
  await page.getByRole('link', { name: 'Resumen', exact: true }).click()
  await expect(rowAt(page, '09:13')).toBeVisible()
  await expect(account(page), 'Diego’s mark must appear only under Diego’s identity').toHaveText(
    'DM'
  )
  expect(
    await page.evaluate(() => document.documentElement.dataset.foreignAttendanceShown),
    'Diego’s mark must never appear under Ada’s avatar during the transition'
  ).toBeUndefined()
})

test('hides the previous student when history identifies a different account and verification fails', async ({
  context,
  page
}) => {
  let historyBelongsToDiego = false
  let accountMismatchDetected = false
  let verificationUnavailable = true
  let verifiedStudent = ada
  let readsDuringMismatch = 0
  await mockSession(context, {
    onHistory: (route, email) => {
      if (!historyBelongsToDiego) return fulfillHistory(route, email)
      readsDuringMismatch += 1
      accountMismatchDetected = true
      return fulfillHistory(route, diego.email)
    },
    onNoticesEmail: () => (historyBelongsToDiego ? diego.email : ada.email)
  })
  await page.route(/\/api\/auth\/me$/, (route) => {
    if (!accountMismatchDetected) return route.fallback()
    return route.fulfill(
      verificationUnavailable ? { status: 503, json: {} } : { json: verifiedStudent }
    )
  })

  await page.goto('/')
  await signIn(page, ada.email)
  const summary = page.getByRole('link', { name: 'Resumen', exact: true })
  await summary.click()
  await expect(rowAt(page, '08:42')).toBeVisible()
  await page.getByRole('link', { name: 'aTempo', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada')

  historyBelongsToDiego = true
  const failedVerification = page.waitForResponse(
    (response) => response.url().endsWith('/api/auth/me') && response.status() === 503
  )
  await summary.click()
  await failedVerification

  await expect(
    account(page),
    'the previous student must stay hidden on verification failure'
  ).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Avisar', exact: true })).toHaveCount(0)
  await expect(page.getByRole('alert')).toContainText(/comprobar la sesión/i)
  await expect(rowAt(page, '09:13')).toHaveCount(0)

  const retry = page.getByRole('button', { name: 'Reintentar', exact: true })
  verificationUnavailable = false
  const sameStudentVerification = page.waitForResponse(
    (response) => response.url().endsWith('/api/auth/me') && response.ok()
  )
  await retry.click()
  await sameStudentVerification
  await expect(page.getByRole('alert')).toContainText(/comprobar la sesión/i)
  await expect(retry).toBeVisible()
  await expect(account(page)).toHaveCount(0)
  await expect(summary).toHaveCount(0)
  await expect(rowAt(page, '08:42')).toHaveCount(0)
  await expect(rowAt(page, '09:13')).toHaveCount(0)
  expect(readsDuringMismatch).toBe(1)

  verifiedStudent = diego
  await retry.click()
  await expect(rowAt(page, '09:13')).toBeVisible()
  await expect(account(page)).toBeVisible()
  await expect(rowAt(page, '08:42')).toHaveCount(0)
})

const unusableIdentityHeaders = [
  { reason: 'missing', headers: undefined },
  { reason: 'malformed', headers: { 'X-Atempo-Student-Email': 'invalid%' } }
]

for (const { reason, headers } of unusableIdentityHeaders) {
  test(`keeps history recoverable when its identity header is ${reason}`, async ({
    context,
    page
  }) => {
    let identityUnavailable = false
    await mockSession(context, {
      onHistory: (route, email) =>
        identityUnavailable
          ? route.fulfill({ json: studentMarks[diego.email], headers })
          : fulfillHistory(route, email)
    })

    await page.goto('/')
    await signIn(page, ada.email)
    const summary = page.getByRole('link', { name: 'Resumen', exact: true })
    await summary.click()
    await expect(rowAt(page, '08:42')).toBeVisible()
    await page.getByRole('link', { name: 'aTempo', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada')

    identityUnavailable = true
    const verification = page.waitForResponse(
      (response) => response.url().endsWith('/api/auth/me') && response.ok()
    )
    await summary.click()
    await verification
    const alert = page.getByRole('alert')
    await expect(alert).toContainText('No hemos podido cargar tu asistencia')
    await expect(account(page)).toBeVisible()
    await expect(loginButton(page)).toHaveCount(0)
    await expect(rowAt(page, '08:42')).toHaveCount(0)
    await expect(rowAt(page, '09:13')).toHaveCount(0)

    identityUnavailable = false
    await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
    await expect(rowAt(page, '08:42')).toBeVisible()
    await expect(rowAt(page, '09:13')).toHaveCount(0)
    await expect(alert).toHaveCount(0)
  })
}

test('returns to login after the current student history retry also gets 401', async ({
  context,
  page
}) => {
  let rejectHistory = false
  const requests: string[] = []
  await mockSession(context, {
    onHistory: (route, email) => {
      if (!rejectHistory) return fulfillHistory(route, email)
      requests.push('history rejected')
      return route.fulfill(signedOut)
    }
  })
  await page.route(/\/api\/auth\/me$/, (route) => {
    if (!rejectHistory) return route.fallback()
    requests.push('same student verified')
    return route.fulfill({ json: ada })
  })
  await page.goto('/')
  await signIn(page, ada.email)
  const summary = page.getByRole('link', { name: 'Resumen', exact: true })
  await summary.click()
  await expect(rowAt(page, '08:42')).toBeVisible()
  await page.getByRole('link', { name: 'aTempo', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada')
  rejectHistory = true
  await summary.click()
  await expect
    .poll(() => requests)
    .toEqual(['history rejected', 'same student verified', 'history rejected'])
  await expect(loginButton(page)).toBeVisible()
  await expect(account(page)).toHaveCount(0)
  await expect(rowAt(page, '08:42')).toHaveCount(0)
})

test('keeps history recoverable when its automatic retry loses the connection', async ({
  context,
  page
}) => {
  let historyUnavailable = false
  const requests: string[] = []
  await mockSession(context, {
    onHistory: (route, email) => {
      if (!historyUnavailable) return fulfillHistory(route, email)
      if (requests.length === 0) {
        requests.push('history rejected')
        return route.fulfill(signedOut)
      }
      requests.push('history connection failed')
      return route.abort('failed')
    }
  })
  await page.route(/\/api\/auth\/me$/, (route) => {
    if (historyUnavailable) requests.push('same student verified')
    return route.fallback()
  })

  await page.goto('/')
  await signIn(page, ada.email)
  const summary = page.getByRole('link', { name: 'Resumen', exact: true })
  await summary.click()
  await expect(rowAt(page, '08:42')).toBeVisible()
  await page.getByRole('link', { name: 'aTempo', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada')

  historyUnavailable = true
  await summary.click()
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('No hemos podido cargar tu asistencia')
  expect(requests).toEqual([
    'history rejected',
    'same student verified',
    'history connection failed'
  ])
  await expect(account(page)).toBeVisible()
  await expect(loginButton(page)).toHaveCount(0)
  await expect(rowAt(page, '08:42')).toHaveCount(0)

  historyUnavailable = false
  await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
  await expect(rowAt(page, '08:42')).toBeVisible()
  await expect(alert).toHaveCount(0)
})

test('focus verification hides an absence draft after a history verification failure', async ({
  context,
  page
}) => {
  let historyRejected = false
  let sessionUnavailable = true
  await mockSession(context, {
    onHistory: (route) => {
      historyRejected = true
      return route.fulfill(signedOut)
    }
  })
  await page.route(/\/api\/auth\/me$/, (route) => {
    if (historyRejected && sessionUnavailable) return route.fulfill({ status: 503, json: {} })
    return route.fallback()
  })

  await page.goto('/')
  await signIn(page, ada.email)
  await page.getByRole('link', { name: 'Resumen', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('No hemos podido cargar tu asistencia')
  await expect(account(page)).toBeVisible()

  await page.getByRole('link', { name: 'Avisar', exact: true }).click()
  await page.getByRole('button', { name: 'No puedo ir', exact: true }).click()
  const reason = page.getByRole('textbox', { name: /Quieres contar por qué/ })
  await reason.fill('Motivo de prueba')
  await expect(reason).toHaveValue('Motivo de prueba')

  const failedVerification = page.waitForResponse('**/api/auth/me')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  expect((await failedVerification).status()).toBe(503)
  await expect(page.getByRole('alert')).toContainText(/comprobar la sesión/i)
  await expect(reason).toHaveCount(0)
  await expect(account(page)).toHaveCount(0)

  sessionUnavailable = false
  await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
  await expect(page).toHaveURL(/\/student\/notice$/)
  await expect(reason).toBeVisible()
  await expect(account(page)).toBeVisible()
})

test('focus verification keeps the general warning when it shares a history request', async ({
  context,
  page
}) => {
  const sessionReadStarted = Promise.withResolvers<void>()
  const releaseSessionRead = Promise.withResolvers<void>()
  let historyRejected = false
  let sessionReads = 0
  await mockSession(context, {
    onHistory: (route) => {
      historyRejected = true
      return route.fulfill(signedOut)
    }
  })
  await page.route(/\/api\/auth\/me$/, async (route) => {
    if (!historyRejected) return route.fallback()
    sessionReads += 1
    sessionReadStarted.resolve()
    await releaseSessionRead.promise
    await route.fulfill({ status: 503, json: {} })
  })

  await page.goto('/')
  await signIn(page, ada.email)
  try {
    await page.getByRole('link', { name: 'Resumen', exact: true }).click()
    await sessionReadStarted.promise
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  } finally {
    releaseSessionRead.resolve()
  }

  await expect(page.getByRole('alert')).toContainText(/comprobar la sesión/i)
  await expect(page.getByRole('button', { name: 'Reintentar', exact: true })).toBeVisible()
  await expect(account(page)).toHaveCount(0)
  expect(sessionReads).toBe(1)
})

const realStudent = {
  email: 'real.student@example.test',
  profile: 'student',
  person: {
    id: '84dbec52-b580-4790-9bb0-2235b9294a06',
    organization_id: '497f515e-7359-423a-bacb-d06037b8c2bd',
    email: 'real.student@example.test',
    first_name: 'Real',
    last_name: 'Student',
    identification_document: '11223344C',
    birth_date: null,
    phone: null,
    roles: ['student'],
    invitation_status: 'active'
  }
}

async function mockRealStudent(
  context: BrowserContext,
  openSessions: (typeof openStudentClass)[] = []
): Promise<void> {
  await mockStudentNotices(context, createNoticeServer(), () => realStudent.email)
  await context.route('**/api/students/me/next-scheduled-session?*', (route) =>
    route.fulfill({ json: { session: null, open_sessions: openSessions } })
  )
  await context.route(/\/api\/students\/me\/attendances$/, (route) =>
    route.fulfill({ json: [], headers: studentHistoryHeaders(realStudent.email) })
  )
  let signedIn = false
  await context.route(/\/api\/auth\/(login|me|check-in-session|refresh|logout)$/, (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/login')) signedIn = true
    if (path.endsWith('/logout')) signedIn = false
    const json = path.endsWith('/check-in-session') ? { ...realStudent, person: null } : realStudent
    return route.fulfill(signedIn ? { json } : signedOut)
  })
}

test('real student uses API history and manual check-in without demo class', async ({
  context,
  page
}) => {
  await mockRealStudent(context, [openStudentClass])
  const sessionId = openStudentClass.session_id
  const mark = {
    sessionId,
    date: openStudentClass.date,
    checkedInAt: '2026-11-11T08:42:00+01:00',
    status: 'present'
  }
  const postedCheckIns: unknown[] = []
  await context.route(/\/api\/students\/me\/attendances$/, (route) =>
    route.fulfill({ json: [mark], headers: studentHistoryHeaders(realStudent.email) })
  )
  await context.route(/\/api\/check-ins$/, (route) => {
    postedCheckIns.push(route.request().postDataJSON())
    return route.fulfill({
      status: 201,
      json: mark,
      headers: { 'X-Atempo-CheckIn-Session': sessionId, 'X-Atempo-CheckIn-Date': mark.date }
    })
  })
  await page.goto('/')
  await signIn(page, realStudent.email)
  await expect(page.getByRole('heading', { name: 'Listas abiertas' })).toBeVisible()
  await expect(page.getByText(openStudentClass.course_name, { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Registrar asistencia' })).toBeVisible()
  await expect(page.getByText('AI Engineering')).toHaveCount(0)
  await page.getByRole('link', { name: 'Resumen', exact: true }).click()
  await expect(rowAt(page, '08:42')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Avisar' })).toBeVisible()

  await page.goto('/student/scan?escribir=true')
  await page.getByRole('combobox', { name: 'Elige tu clase' }).selectOption(sessionId)
  await page.getByLabel('Código de la clase').fill('123456')
  await page.getByRole('button', { name: 'Registrar', exact: true }).click()
  await expect(page).toHaveURL(new RegExp('/student/registered\\?session_id=' + sessionId + '$'))
  await expect(page.getByText('08:42', { exact: true })).toBeVisible()
  await expect(page.getByText('AI Engineering')).toHaveCount(0)
  await page.getByRole('link', { name: 'Volver al inicio' }).click()
  const openClass = page.getByRole('listitem').filter({ hasText: openStudentClass.course_name })
  await expect(openClass.getByText('Presente', { exact: true })).toBeVisible()
  expect(postedCheckIns).toEqual([
    expect.objectContaining({ code: '123456', session_id: sessionId, method: 'manual' })
  ])
})

test('real student history retries an error and shows empty API history', async ({
  context,
  page
}) => {
  await mockRealStudent(context)
  let requests = 0
  let available = false
  await context.route(/\/api\/students\/me\/attendances$/, (route) => {
    requests += 1
    return available
      ? route.fulfill({ json: [], headers: studentHistoryHeaders(realStudent.email) })
      : route.fulfill({ status: 503, json: {} })
  })
  await page.goto('/')
  await signIn(page, realStudent.email)
  await page.getByRole('link', { name: 'Resumen', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('No hemos podido cargar tu asistencia.')
  const requestsBeforeRetry = requests
  available = true
  await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
  await expect(page.getByText('Aún no tienes clases. Nos vemos en la primera.')).toBeVisible()
  expect(requests).toBe(requestsBeforeRetry + 1)
})

test('real student invalid or failed manual code never confirms attendance', async ({
  context,
  page
}) => {
  await mockRealStudent(context, [openStudentClass])
  let requests = 0
  await context.route(/\/api\/check-ins$/, (route) => {
    requests += 1
    return route.fulfill({ status: 503, json: {} })
  })
  await context.route('**/api/check-ins/receipt', (route) =>
    route.fulfill({ status: 503, json: {} })
  )
  await page.goto('/')
  await signIn(page, realStudent.email)
  await expect(page.getByRole('link', { name: 'Registrar asistencia' })).toBeVisible()
  await page.goto('/student/scan?escribir=true')
  await page
    .getByRole('combobox', { name: 'Elige tu clase' })
    .selectOption(openStudentClass.session_id)
  const code = page.getByLabel('Código de la clase')
  const register = page.getByRole('button', { name: 'Registrar', exact: true })
  await code.fill('123')
  await register.click()
  await expect(
    page.getByRole('alert').filter({ hasText: 'Ese código no es de esta clase.' })
  ).toBeVisible()
  expect(requests).toBe(0)
  await code.fill('123456')
  await register.click()
  await expect(
    page.getByText('No hay conexión con aTempo. Prueba otra vez en un momento.')
  ).toBeVisible()
  await expect(page).toHaveURL(/\/student\/scan\?escribir=true$/)
  expect(requests).toBe(1)
})

test('real student sends absence and late notices and sees only their API history', async ({
  context,
  page
}) => {
  await mockRealStudent(context)
  const server = await mockStudentNotices(context, createNoticeServer(), () => realStudent.email)
  await context.route(/\/api\/students\/me\/attendances$/, (route) =>
    route.fulfill({ json: [], headers: studentHistoryHeaders(realStudent.email) })
  )
  await page.goto('/')
  await signIn(page, realStudent.email)
  await page.getByRole('link', { name: 'Avisar' }).click()
  await page.locator('#hora-llegada').fill('09:00')
  await page.locator('#motivo').fill('Llegada real')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await expect(page).toHaveURL(/\/student\/dashboard$/)
  await page.getByRole('link', { name: 'Avisar' }).click()
  await page.getByRole('button', { name: 'No puedo ir' }).click()
  await page.locator('#motivo').fill('Ausencia real')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await expect(page).toHaveURL(/\/student\/dashboard$/)
  expect(
    server.sent.map(({ kind, arrivalTime, expected_email }) => ({
      kind,
      arrivalTime,
      expected_email
    }))
  ).toEqual([
    { kind: 'late', arrivalTime: '09:00', expected_email: realStudent.email },
    { kind: 'absence', arrivalTime: undefined, expected_email: realStudent.email }
  ])
  await page.getByRole('link', { name: 'Resumen', exact: true }).click()
  await expect(page.getByRole('cell', { name: 'Llegada real' })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Ausencia real' })).toBeVisible()
  await expect(page.getByText('AI Engineering')).toHaveCount(0)
})

test('real student can submit a weekend notice', async ({ context, page }) => {
  await page.clock.setFixedTime(new Date('2026-12-05T09:00:00'))
  await mockRealStudent(context)
  const server = await mockStudentNotices(context, createNoticeServer(), () => realStudent.email)
  await page.goto('/')
  await signIn(page, realStudent.email)
  await page.getByRole('link', { name: 'Avisar' }).click()
  await page.getByRole('button', { name: 'No puedo ir' }).click()
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await expect(page).toHaveURL(/\/student\/dashboard$/)
  expect(server.sent).toEqual([expect.objectContaining({ kind: 'absence', date: '2026-12-05' })])
})

test('real student notice errors stay on the form and do not confirm', async ({
  context,
  page
}) => {
  await mockRealStudent(context)
  await context.route(/\/api\/students\/me\/notices$/, (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 503, json: {} })
      : route.fulfill({ json: [], headers: studentHistoryHeaders(realStudent.email) })
  )
  await page.goto('/')
  await signIn(page, realStudent.email)
  await page.getByRole('link', { name: 'Avisar' }).click()
  await page.getByRole('button', { name: 'No puedo ir' }).click()
  await page.locator('#motivo').fill('Cita médica')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('No se pudo enviar el aviso')
  await expect(page.locator('#motivo')).toHaveValue('Cita médica')
  await expect(page).toHaveURL(/\/student\/notice$/)
})

test('real student cannot see another account notice response', async ({ context, page }) => {
  await mockRealStudent(context)
  await context.route(/\/api\/students\/me\/attendances$/, (route) =>
    route.fulfill({ json: [], headers: studentHistoryHeaders(realStudent.email) })
  )
  await context.route(/\/api\/students\/me\/notices$/, (route) =>
    route.fulfill({
      json: [
        {
          id: 'foreign',
          kind: 'absence',
          date: '2026-11-11',
          arrivalTime: null,
          reason: 'Aviso ajeno',
          createdAt: '2026-11-10T12:00:00Z'
        }
      ],
      headers: studentHistoryHeaders('other@example.test')
    })
  )
  await page.goto('/')
  await signIn(page, realStudent.email)
  await page.getByRole('link', { name: 'Resumen', exact: true }).click()
  await expect(page.getByText('Aviso ajeno')).toHaveCount(0)
  await expect(page.getByRole('alert')).toContainText('No se pudo comprobar la sesión')
})

test('real student sees server error when the selected date has no scheduled class', async ({
  context,
  page
}) => {
  await mockRealStudent(context)
  let posts = 0
  await context.route(/\/api\/students\/me\/notices$/, (route) => {
    if (route.request().method() === 'POST') {
      posts += 1
      return route.fulfill({ status: 403, json: { code: 'STUDENT_NOT_ENROLLED' } })
    }
    return route.fulfill({ json: [], headers: studentHistoryHeaders(realStudent.email) })
  })
  await page.goto('/')
  await signIn(page, realStudent.email)
  await page.getByRole('link', { name: 'Avisar' }).click()
  await page.getByRole('button', { name: 'No puedo ir' }).click()
  await page.locator('#motivo').fill('Fecha sin clase')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('No estás matriculado')
  await expect(page.locator('#motivo')).toHaveValue('Fecha sin clase')
  await expect(page.getByText('Gracias por avisar')).toHaveCount(0)
  await expect(page).toHaveURL(/\/student\/notice$/)
  expect(posts).toBe(1)
})
