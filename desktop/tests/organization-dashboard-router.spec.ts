import { expect, test, type Page } from '@playwright/test'
import { isContractRequest, sendWithRefresh } from '../src/main/routerRequest'
import type { AuthUser } from '../src/preload/auth'
import type { RouterRequest, RouterResponse } from '../src/preload/router'
import en from '../src/renderer/src/locales/en.json'
import es from '../src/renderer/src/locales/es.json'
import { getOrganizationDashboard } from '../src/renderer/src/organization/organizationDashboardApi'
import {
  organizationExample,
  type OrganizationDashboard
} from '../src/renderer/src/organization/organizationExample'
import { exampleStudent } from '../src/renderer/src/student/studentExample'
import { FakeAdminServer } from './adminApiFake'
import {
  openBuiltRenderer,
  startStub,
  type Handler,
  type Stub,
  type StubReply
} from './helpers/routerStub'

type Json = Record<string, unknown>
type TestWindow = {
  api: { router: { request: (request: RouterRequest) => Promise<RouterResponse> } }
}

const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
let requests: RouterRequest[] = []

function installRouter(
  reply: (request: RouterRequest) => RouterResponse | Promise<RouterResponse>
): void {
  requests = []
  const router: TestWindow['api']['router'] = {
    request: async (request) => {
      requests.push(request)
      return reply(request)
    }
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { api: { router } } satisfies TestWindow
  })
}

function restoreWindow(): void {
  if (originalWindowDescriptor === undefined) Reflect.deleteProperty(globalThis, 'window')
  else Object.defineProperty(globalThis, 'window', originalWindowDescriptor)
}

function okReply(body: unknown): RouterResponse {
  return { kind: 'response', status: 200, statusText: 'OK', body }
}

function statusReply(status: number): RouterResponse {
  return { kind: 'response', status, statusText: '', body: { code: 'ERROR' } }
}

function bodyWith(change: (body: Json) => void): Json {
  const body = structuredClone(organizationExample) as unknown as Json
  change(body)
  return body
}

function itemsOf(body: Json, key: string): Json[] {
  return body[key] as Json[]
}

const invalidBodies: [string, (body: Json) => void][] = [
  ['an extra top-level key', (body) => (body.extra = 1)],
  ['a missing quality list', (body) => delete body.quality],
  ['an impossible calendar date', (body) => ((body.period as Json).from = '2026-02-30')],
  [
    'a profile role that is not the administration role',
    (body) => ((body.profile as Json).role = 'organization.roles.teacher')
  ],
  ['a negative student count', (body) => (body.reviewStudentCount = -1)],
  [
    'a non-integer justified absences',
    (body) => (itemsOf(body, 'courses')[0].justifiedAbsences = 1.5)
  ],
  [
    'a metric without its percentage',
    (body) => (itemsOf(body, 'courses')[0].absences = { count: 1, base: 2 })
  ],
  [
    'a metric with a text count',
    (body) => (itemsOf(body, 'courses')[0].delays = { count: 'x', base: 1, percentage: 1 })
  ],
  ['an unknown pending kind', (body) => (itemsOf(body, 'pending')[0].kind = 'unknown')],
  ['a quality key outside the four notes', (body) => (itemsOf(body, 'quality')[0].key = 'x')],
  ['a provisional flag that is not a boolean', (body) => (body.provisional = 'yes')],
  [
    'a student pattern without sessions',
    (body) => (itemsOf(body, 'students')[0].patterns = [{ kind: 'absence', count: 1 }])
  ],
  ['a blank organization name', (body) => (body.organization = ' ')]
]

test.describe('organization dashboard client', () => {
  test.afterEach(() => restoreWindow())

  test('asks the router for the dashboard with the device time zone', async () => {
    installRouter(() => okReply(organizationExample))
    const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone
    const path = `/organization/dashboard?${new URLSearchParams({ time_zone: timeZone })}`

    await getOrganizationDashboard()

    expect(requests).toEqual([{ method: 'GET', path }])
    expect(isContractRequest(requests[0])).toBe(true)
  })

  test('accepts the body that api-router publishes', async () => {
    installRouter(() => okReply(structuredClone(organizationExample)))

    expect(await getOrganizationDashboard()).toEqual({
      kind: 'ready',
      dashboard: organizationExample
    })
  })

  test('rejects bodies that do not match the organization dashboard', async () => {
    for (const [, change] of invalidBodies) {
      installRouter(() => okReply(bodyWith(change)))
      expect(await getOrganizationDashboard()).toEqual({ kind: 'error' })
    }
    for (const body of [null, [], 'organization']) {
      installRouter(() => okReply(body))
      expect(await getOrganizationDashboard()).toEqual({ kind: 'error' })
    }
  })

  test('maps 401 to signed out, 403 to forbidden and other failures to error', async () => {
    const cases: [RouterResponse, unknown][] = [
      [statusReply(401), { kind: 'signed-out' }],
      [statusReply(403), { kind: 'forbidden' }],
      [statusReply(503), { kind: 'error' }],
      [statusReply(500), { kind: 'error' }],
      [{ kind: 'no-response', reason: 'timeout' }, { kind: 'error' }],
      [{ kind: 'no-response', reason: 'network' }, { kind: 'error' }]
    ]
    for (const [reply, expected] of cases) {
      installRouter(() => reply)
      expect(await getOrganizationDashboard()).toEqual(expected)
    }
  })

  test('reports a router call that throws as error', async () => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        api: {
          router: {
            request: async () => {
              throw new Error('bridge closed')
            }
          }
        }
      }
    })

    expect(await getOrganizationDashboard()).toEqual({ kind: 'error' })
  })
})

const dashboardPath = '/organization/dashboard'
const dashboardUrl = `${dashboardPath}?time_zone=America%2FLos_Angeles`
const notFound: StubReply = { status: 404, body: {} }

function administrator(email: string, organizationId: string): AuthUser {
  return {
    email,
    person: {
      id: `person-${organizationId}`,
      organization_id: organizationId,
      roles: ['organization_admin'],
      invitation_status: 'active'
    }
  }
}

const adminA = administrator('admin-a@example.test', 'org-a')
const adminB = administrator('admin-b@example.test', 'org-b')
const studentAccount: AuthUser = {
  email: exampleStudent.email,
  person: {
    id: 'person-student',
    organization_id: 'org-a',
    roles: ['student'],
    invitation_status: 'active'
  }
}
const tokens: Record<string, string> = {
  [adminA.email]: 'token-admin-a',
  [adminB.email]: 'token-admin-b'
}

function tokenFor(user: AuthUser | null): string | null {
  return user === null ? null : (tokens[user.email] ?? null)
}

// Cuerpo válido de `api-router`. Sin `provisional`, el aviso de resultados provisionales no
// compite con el aviso de error en las pruebas de estados.
function dashboardBody(change?: (body: OrganizationDashboard) => void): OrganizationDashboard {
  const body = structuredClone(organizationExample)
  change?.(body)
  return body
}

function settledBody(change?: (body: OrganizationDashboard) => void): OrganizationDashboard {
  return dashboardBody((body) => {
    body.provisional = false
    change?.(body)
  })
}

function dashboardRequests(stub: Stub): Stub['requests'] {
  return stub.requests.filter(({ url }) => url === dashboardUrl)
}

type Session = {
  user: AuthUser | null
  accessToken: string | null
  refreshes: number
  completed: number
}
type OpenOptions = {
  me: AuthUser | null
  transport?: 'http' | 'mock'
  hash?: string
  meReady?: Promise<void>
  // Cuentas que el login simulado acepta; sin ellas, el login rechaza.
  logins?: AuthUser[]
  // Idioma activo al cargar (atempo-lang); el Resumen lo toma al pintar.
  language?: 'es' | 'en'
}

// Abre el renderer compilado con el puente de sesión simulado y el router en el stub HTTP.
async function openDashboard(page: Page, stub: Stub, options: OpenOptions): Promise<Session> {
  const session: Session = {
    user: options.me,
    accessToken: tokenFor(options.me),
    refreshes: 0,
    completed: 0
  }
  await page.exposeFunction('requestRouterForTest', async (request: RouterRequest) => {
    expect(isContractRequest(request)).toBe(true)
    const reply = await sendWithRefresh(stub.url, request, {
      accessToken: session.accessToken,
      budget: 10_000,
      refresh: async () => {
        session.refreshes++
        return { kind: 'rejected' }
      },
      signOut: () => {
        session.accessToken = null
        return true
      }
    })
    session.completed++
    return reply
  })
  await page.exposeFunction('meForTest', async () => {
    await options.meReady
    return session.user
  })
  await page.exposeFunction('logoutForTest', () => {
    session.accessToken = null
    session.user = null
  })
  await page.exposeFunction('loginForTest', ({ email }: { email: string }) => {
    const user = (options.logins ?? []).find((candidate) => candidate.email === email)
    if (user === undefined) throw new Error('INVALID_CREDENTIALS')
    session.user = user
    session.accessToken = tokenFor(user)
    return user
  })
  await page.addInitScript((configured: boolean) => {
    Object.defineProperty(window, 'api', {
      value: {
        auth: {
          isConfigured: async () => configured,
          me: () => Reflect.get(window, 'meForTest')(),
          login: (request: { email: string }) => Reflect.get(window, 'loginForTest')(request),
          logout: () => Reflect.get(window, 'logoutForTest')()
        },
        router: { request: Reflect.get(window, 'requestRouterForTest') }
      }
    })
  }, options.transport !== 'mock')
  await openBuiltRenderer(
    page,
    options.language ?? 'en',
    `?apiTransport=${options.transport ?? 'http'}`,
    options.hash ?? `#${dashboardPath}`
  )
  return session
}

// Cambia de cuenta en la misma ventana: el puente devuelve la sesión nueva al recargar, como al
// restaurar la sesión de Auth0 al arrancar.
async function signInAs(page: Page, session: Session, user: AuthUser): Promise<void> {
  session.user = user
  session.accessToken = tokenFor(user)
  await page.reload()
}

async function openDashboardAgain(page: Page): Promise<void> {
  await page.evaluate(() => {
    location.hash = '#/'
  })
  await page.evaluate(() => {
    location.hash = '#/organization/dashboard'
  })
}

test.describe('organization dashboard in the compiled renderer with the router stub', () => {
  test.use({ locale: 'en-US', timezoneId: 'America/Los_Angeles' })

  test('shows each administrator only the data of the organization of the session', async ({
    page
  }) => {
    const stub = await startStub(({ url, authorization }) => {
      if (url !== dashboardUrl) return notFound
      if (authorization === `Bearer ${tokens[adminA.email]}`) {
        return { status: 200, body: dashboardBody() }
      }
      if (authorization === `Bearer ${tokens[adminB.email]}`) {
        return {
          status: 200,
          body: dashboardBody((body) => {
            body.organization = 'Colegio Norte'
            body.courses[0].name = 'Matemáticas B'
          })
        }
      }
      return { status: 401, body: {} }
    })
    try {
      const session = await openDashboard(page, stub, { me: adminA })
      await expect(page.getByText(organizationExample.organization).first()).toBeVisible()

      await signInAs(page, session, adminB)

      await expect(page.getByText('Colegio Norte').first()).toBeVisible()
      await expect(page.getByText('Matemáticas B').first()).toBeVisible()
      await expect(page.getByText(organizationExample.organization)).toHaveCount(0)
      await expect(
        page.getByRole('table').getByText(organizationExample.courses[0].name)
      ).toHaveCount(0)
      expect(dashboardRequests(stub).map(({ authorization }) => authorization)).toEqual([
        `Bearer ${tokens[adminA.email]}`,
        `Bearer ${tokens[adminB.email]}`
      ])
    } finally {
      await stub.close()
    }
  })

  test('asks again and shows the new value when the route is opened again', async ({ page }) => {
    let courseName = organizationExample.courses[0].name
    const stub = await startStub(({ url }) =>
      url === dashboardUrl
        ? { status: 200, body: dashboardBody((body) => (body.courses[0].name = courseName)) }
        : notFound
    )
    try {
      await openDashboard(page, stub, { me: adminA })
      const table = page.getByRole('table')
      await expect(table.getByText(organizationExample.courses[0].name)).toBeVisible()

      courseName = 'Inglés · C1'
      await openDashboardAgain(page)

      await expect(table.getByText('Inglés · C1')).toBeVisible()
      await expect(table.getByText(organizationExample.courses[0].name)).toHaveCount(0)
      expect(dashboardRequests(stub).map(({ url }) => url)).toEqual([dashboardUrl, dashboardUrl])
    } finally {
      await stub.close()
    }
  })

  test('announces the loading state and paints nothing before the response', async ({ page }) => {
    const reply = Promise.withResolvers<void>()
    const stub = await startStub(({ url }) =>
      url === dashboardUrl
        ? { status: 200, body: dashboardBody(), waitFor: reply.promise }
        : notFound
    )
    try {
      await openDashboard(page, stub, { me: adminA })
      await expect(page.getByRole('status')).toHaveText(en.organization.status.loading)
      await expect(page.getByText(organizationExample.organization)).toHaveCount(0)
      await expect(page.getByText(en.organization.prototypeBadge)).toHaveCount(0)
      await expect(page.getByText(organizationExample.courses[0].name)).toHaveCount(0)

      reply.resolve()
      await expect(page.getByRole('status')).toHaveCount(0)
      await expect(page.getByText(organizationExample.organization).first()).toBeVisible()
    } finally {
      reply.resolve()
      await stub.close()
    }
  })

  test('paints an empty organization without alert, example or prototype badge', async ({
    page
  }) => {
    const empty = settledBody((body) => {
      body.courses = []
      body.students = []
      body.reviewStudentCount = 0
      body.pending = [{ kind: 'openSessions', count: 0 }]
      body.quality = [{ key: 'organization.quality.noClosedSessions' }]
    })
    const stub = await startStub(({ url }) =>
      url === dashboardUrl ? { status: 200, body: empty } : notFound
    )
    try {
      await openDashboard(page, stub, { me: adminA })
      await expect(page.getByText(organizationExample.organization).first()).toBeVisible()
      await expect(page.getByText(en.organization.courses.empty)).toBeVisible()
      await expect(page.getByText(en.organization.students.empty)).toBeVisible()
      await expect(page.getByText(en.organization.quality.noClosedSessions)).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect(page.getByText(en.organization.prototypeBadge)).toHaveCount(0)
      await expect(page.getByText(organizationExample.courses[0].name)).toHaveCount(0)
    } finally {
      await stub.close()
    }
  })

  test('tells unknown metrics apart from zero', async ({ page }) => {
    const incomplete = dashboardBody((body) => {
      body.courses[0].absences = { count: null, base: null, percentage: null }
      body.courses[1].delays = { count: 0, base: 0, percentage: 0 }
      body.courses[2].absences = { count: 0, base: 150, percentage: 0 }
    })
    const stub = await startStub(({ url }) =>
      url === dashboardUrl ? { status: 200, body: incomplete } : notFound
    )
    try {
      await openDashboard(page, stub, { me: adminA })
      const table = page.getByRole('table')
      await expect(table.getByText(en.organization.metric.noData, { exact: true })).toHaveCount(2)
      await expect(table.getByText('0%', { exact: true })).toBeVisible()
      await expect(table.getByText('0 of 150', { exact: true })).toBeVisible()
      await expect(page.locator('body')).not.toContainText(/NaN|Infinity|null|undefined/)
    } finally {
      await stub.close()
    }
  })

  for (const { cause, failure } of [
    {
      cause: 'a server error',
      failure: { status: 503, body: { code: 'POSTGRES_API_UNAVAILABLE' } } as StubReply | null
    },
    { cause: 'a disconnected network request', failure: null },
    {
      cause: 'an invalid response',
      failure: { status: 200, body: { ...settledBody(), extra: true } } as StubReply | null
    }
  ]) {
    test(`shows a retryable error for ${cause} and never the example`, async ({ page }) => {
      let reply: StubReply | null = failure
      const stub = await startStub(({ url }) => (url === dashboardUrl ? reply : notFound))
      try {
        await openDashboard(page, stub, { me: adminA })
        await expect(page.getByRole('alert')).toHaveText(en.organization.status.error)
        await expect(page.getByText(organizationExample.organization)).toHaveCount(0)
        await expect(page.getByText(organizationExample.courses[0].name)).toHaveCount(0)
        await expect(page.getByText(en.organization.prototypeBadge)).toHaveCount(0)

        reply = { status: 200, body: settledBody() }
        await page.getByRole('button', { name: en.organization.status.retry, exact: true }).click()
        await expect(page.getByText(organizationExample.organization).first()).toBeVisible()
        await expect(page.getByRole('alert')).toHaveCount(0)
        expect(dashboardRequests(stub)).toHaveLength(2)
      } finally {
        await stub.close()
      }
    })
  }

  test('returns to the login when the router answers 401 and the renewal is rejected', async ({
    page
  }) => {
    const stub = await startStub(({ url }) =>
      url === dashboardUrl ? { status: 401, body: { code: 'INVALID_TOKEN' } } : notFound
    )
    try {
      const session = await openDashboard(page, stub, { me: adminA })
      await expect(
        page.getByRole('button', { name: en.login.form.submit, exact: true })
      ).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)
      expect(session.refreshes).toBe(1)
      expect(session.accessToken).toBeNull()
      expect(dashboardRequests(stub)).toHaveLength(1)
    } finally {
      await stub.close()
    }
  })

  test('shows the access notice on 403 without data or example', async ({ page }) => {
    const stub = await startStub(({ url }) =>
      url === dashboardUrl ? { status: 403, body: { code: 'FORBIDDEN' } } : notFound
    )
    try {
      await openDashboard(page, stub, { me: adminA })
      await expect(
        page.getByRole('heading', { name: en.organization.noAccess.title, exact: true })
      ).toBeVisible()
      await expect(
        page.getByRole('link', { name: en.organization.noAccess.goToLogin, exact: true })
      ).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect(page.getByText(organizationExample.organization)).toHaveCount(0)
      await expect(page.getByText(organizationExample.courses[0].name)).toHaveCount(0)
    } finally {
      await stub.close()
    }
  })

  test('shows the access notice and sends nothing without an administrative session', async ({
    page
  }) => {
    const stub = await startStub(() => ({ status: 200, body: dashboardBody() }))
    try {
      await openDashboard(page, stub, { me: studentAccount })
      await expect(
        page.getByRole('heading', { name: en.organization.noAccess.title, exact: true })
      ).toBeVisible()
      expect(stub.requests).toHaveLength(0)
    } finally {
      await stub.close()
    }
  })

  test('shows the access notice without a session once the login check has finished', async ({
    page
  }) => {
    const stub = await startStub(() => ({ status: 200, body: dashboardBody() }))
    try {
      await openDashboard(page, stub, { me: null, hash: '#/' })
      await expect(
        page.getByRole('button', { name: en.login.form.submit, exact: true })
      ).toBeVisible()
      await page.evaluate(() => {
        location.hash = '#/organization/dashboard'
      })
      await expect(
        page.getByRole('heading', { name: en.organization.noAccess.title, exact: true })
      ).toBeVisible()
      expect(stub.requests).toHaveLength(0)
    } finally {
      await stub.close()
    }
  })

  test('keeps the route hidden until the session check answers', async ({ page }) => {
    const checked = Promise.withResolvers<void>()
    const stub = await startStub(({ url }) =>
      url === dashboardUrl ? { status: 200, body: dashboardBody() } : notFound
    )
    try {
      await openDashboard(page, stub, { me: adminA, meReady: checked.promise })
      await expect(page.getByText(organizationExample.organization)).toHaveCount(0)
      await expect(
        page.getByRole('heading', { name: en.organization.noAccess.title, exact: true })
      ).toHaveCount(0)
      expect(stub.requests).toHaveLength(0)

      checked.resolve()
      await expect(page.getByText(organizationExample.organization).first()).toBeVisible()
    } finally {
      checked.resolve()
      await stub.close()
    }
  })

  test('discards a late response after leaving the route', async ({ page }) => {
    const release = Promise.withResolvers<void>()
    let firstRequest = true
    const stub = await startStub(({ url }) => {
      if (url !== dashboardUrl) return notFound
      if (firstRequest) {
        firstRequest = false
        return { status: 200, body: dashboardBody(), waitFor: release.promise }
      }
      return {
        status: 200,
        body: dashboardBody((body) => (body.courses[0].name = 'Inglés · C1'))
      }
    })
    try {
      const session = await openDashboard(page, stub, { me: adminA })
      await expect(page.getByRole('status')).toBeVisible()

      await openDashboardAgain(page)
      const table = page.getByRole('table')
      await expect(table.getByText('Inglés · C1')).toBeVisible()

      release.resolve()
      await expect.poll(() => session.completed).toBe(2)
      await expect(table.getByText('Inglés · C1')).toBeVisible()
      await expect(table.getByText(organizationExample.courses[0].name)).toHaveCount(0)
    } finally {
      release.resolve()
      await stub.close()
    }
  })

  test('keeps the prototype badge and the example in the isolated demo without router requests', async ({
    page
  }) => {
    const stub = await startStub(() => ({ status: 200, body: dashboardBody() }))
    try {
      const session = await openDashboard(page, stub, { me: null, transport: 'mock' })
      await expect(page.getByText(en.organization.prototypeBadge)).toBeVisible()
      await expect(page.getByText(organizationExample.courses[0].name).first()).toBeVisible()
      expect(session.completed).toBe(0)
      expect(stub.requests).toHaveLength(0)
    } finally {
      await stub.close()
    }
  })
})

// Administración con los datos de FakeAdminServer para que `/admin` cargue tras el login.
function fakeAdministration(): FakeAdminServer {
  const fake = new FakeAdminServer()
  fake.people = [adminA, adminB].map((user) => ({
    ...fake.people[0],
    id: `person-${user.person?.organization_id ?? 'org'}-${user.email}`,
    organization_id: fake.organization.id,
    email: user.email,
    roles: ['organization_admin'],
    invitation_status: 'active'
  }))
  return fake
}

function accountOf(fake: FakeAdminServer, email: string): AuthUser {
  const person = fake.sessionPerson(email)
  if (person === null) throw new Error('ADMIN_NOT_IN_FAKE_SERVER')
  return { email, person }
}

// Las rutas de organización van a la API de administración falsa; el resto, al stub del Resumen.
function routeAdministration(fake: FakeAdminServer, dashboard: Handler): Handler {
  return (request) => {
    if (!request.url.startsWith('/organizations')) return dashboard(request)
    const reply = fake.handle(request.method, request.url, request.body)
    return { status: reply.status, body: reply.json }
  }
}

function sectionByHeading(page: Page, id: string): ReturnType<Page['locator']> {
  return page.locator(`section[aria-labelledby="${id}"]`)
}

async function logInWith(page: Page, email: string): Promise<void> {
  await page.locator('#email').fill(email)
  await page.locator('#password').fill('clave-de-prueba-1')
  await page.getByRole('button', { name: en.login.form.submit, exact: true }).click()
}

const requiredNewTexts = [
  'organization.status.loading',
  'organization.status.error',
  'organization.status.retry',
  'organization.noAccess.title',
  'organization.noAccess.body',
  'organization.noAccess.goToLogin',
  'organization.backToAdministration',
  'organization.pending.notCounted',
  'organization.courses.absencesNote',
  'organization.courses.delaysNote',
  'organization.review.excusedExcluded'
]

function textAt(tree: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node as Json | undefined)?.[part], tree)
}

function leafKeys(tree: Json, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const where = prefix === '' ? key : `${prefix}.${key}`
    const isPlural = typeof value === 'object' && value !== null && 'other' in value
    return typeof value === 'object' && value !== null && !isPlural
      ? leafKeys(value as Json, where)
      : [where]
  })
}

test.describe('organization dashboard entry, account change and layout in the compiled renderer', () => {
  test.use({ locale: 'en-US', timezoneId: 'America/Los_Angeles' })

  test('links the administration header to the summary and back', async ({ page }) => {
    const fake = fakeAdministration()
    const stub = await startStub(
      routeAdministration(fake, ({ url }) =>
        url === dashboardUrl ? { status: 200, body: settledBody() } : notFound
      )
    )
    try {
      await openDashboard(page, stub, { me: accountOf(fake, adminA.email), hash: '#/admin' })
      await page.getByRole('link', { name: en.organization.summary, exact: true }).click()
      await expect(page.getByText(organizationExample.organization).first()).toBeVisible()
      await expect(
        page.getByRole('heading', { level: 1, name: en.organization.summary })
      ).toBeVisible()

      await page
        .getByRole('link', { name: en.organization.backToAdministration, exact: true })
        .click()
      await expect(page).toHaveURL(/#\/admin$/)
      await expect(
        page.getByRole('navigation', { name: 'Administration', exact: true })
      ).toBeVisible()
    } finally {
      await stub.close()
    }
  })

  test('hides the excused line and shows one pending card when the router sends no justified absences', async ({
    page
  }) => {
    const stub = await startStub(({ url }) =>
      url === dashboardUrl
        ? {
            status: 200,
            body: settledBody((body) => {
              for (const course of body.courses) course.justifiedAbsences = 0
              body.pending = [{ kind: 'openSessions', count: 2 }]
            })
          }
        : notFound
    )
    try {
      await openDashboard(page, stub, { me: adminA })
      await expect(page.getByRole('table')).toBeVisible()
      await expect(page.getByRole('table').getByText(/excused/)).toHaveCount(0)

      const pending = sectionByHeading(page, 'pending-heading')
      await expect(pending.locator('li')).toHaveCount(1)
      await expect(pending.locator('ul')).not.toHaveClass(/sm:grid-cols-/)
      await expect(pending.getByText(en.organization.pending.openSessions.label)).toBeVisible()
      await expect(pending.getByText(en.organization.pending.notCounted)).toBeVisible()
    } finally {
      await stub.close()
    }
  })

  test('keeps the excused line and the three pending kinds in the isolated demo', async ({
    page
  }) => {
    const stub = await startStub(() => ({ status: 200, body: dashboardBody() }))
    try {
      await openDashboard(page, stub, { me: null, transport: 'mock' })
      await expect(
        page
          .getByRole('table')
          .getByText(/excused/)
          .first()
      ).toBeVisible()

      const pending = sectionByHeading(page, 'pending-heading')
      await expect(pending.locator('li')).toHaveCount(3)
      await expect(pending.locator('ul')).toHaveClass(/sm:grid-cols-3/)
      await expect(pending.getByText(en.organization.pending.notCounted)).toHaveCount(0)
    } finally {
      await stub.close()
    }
  })

  test('has the same organization keys in Spanish and English and no empty new text', () => {
    const spanish = leafKeys(es.organization as Json).sort()
    const english = leafKeys(en.organization as Json).sort()
    expect(english).toEqual(spanish)

    for (const key of requiredNewTexts) {
      expect(textAt(es, key), key).toEqual(expect.any(String))
      expect(textAt(en, key), key).toEqual(expect.any(String))
      expect(String(textAt(es, key)).trim(), key).not.toBe('')
      expect(String(textAt(en, key)).trim(), key).not.toBe('')
    }
  })

  test('keeps a long course name inside a 390 px page', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const longCourse = 'Matemáticas aplicadas a proyectos reales de la clase '.repeat(4).trim()
    const stub = await startStub(({ url }) =>
      url === dashboardUrl
        ? {
            status: 200,
            body: settledBody((body) => {
              body.courses[0].name = longCourse
            })
          }
        : notFound
    )
    try {
      await openDashboard(page, stub, { me: adminA })
      await expect(page.getByText(longCourse, { exact: true }).first()).toBeVisible()

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      expect(overflow).toBeLessThanOrEqual(0)
    } finally {
      await stub.close()
    }
  })

  test('keeps a long student name without spaces inside a 390 px page', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const longStudent = `Ana${'María'.repeat(14)}`
    const stub = await startStub(({ url }) =>
      url === dashboardUrl
        ? {
            status: 200,
            body: settledBody((body) => {
              body.students[0].name = longStudent
            })
          }
        : notFound
    )
    try {
      await openDashboard(page, stub, { me: adminA })
      await expect(page.getByRole('heading', { name: longStudent, exact: true })).toBeVisible()

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      expect(overflow).toBeLessThanOrEqual(0)
    } finally {
      await stub.close()
    }
  })

  // CB-07: los textos fijos salen en el idioma activo; los datos del router llegan tal cual.
  for (const [language, texts] of [
    ['es', es],
    ['en', en]
  ] as const) {
    test(`shows the fixed texts of the summary in ${language} and the router data unchanged`, async ({
      page
    }) => {
      const studentName = 'Zoë Ñúñez-Ortega'
      const stub = await startStub(({ url }) =>
        url === dashboardUrl
          ? {
              status: 200,
              body: settledBody((body) => {
                body.students[0].name = studentName
              })
            }
          : notFound
      )
      try {
        await openDashboard(page, stub, { me: adminA, language })
        await expect(
          page.getByRole('heading', { level: 1, name: texts.organization.summary, exact: true })
        ).toBeVisible()
        await expect(
          sectionByHeading(page, 'pending-heading').getByRole('heading', {
            name: texts.organization.pending.heading,
            exact: true
          })
        ).toBeVisible()
        await expect(page.getByRole('heading', { name: studentName, exact: true })).toBeVisible()
        await expect(
          page.getByRole('group', { name: texts.language.title, exact: true })
        ).toHaveCount(0)
      } finally {
        await stub.close()
      }
    })
  }

  test('shows the data of the administrator who logs in after a logout', async ({ page }) => {
    const fake = fakeAdministration()
    const accountA = accountOf(fake, adminA.email)
    const accountB = accountOf(fake, adminB.email)
    const stub = await startStub(
      routeAdministration(fake, ({ url, authorization }) => {
        if (url !== dashboardUrl) return notFound
        if (authorization === `Bearer ${tokens[adminB.email]}`) {
          return {
            status: 200,
            body: settledBody((body) => {
              body.organization = 'Colegio Norte'
              body.courses[0].name = 'Matemáticas B'
            })
          }
        }
        return { status: 200, body: settledBody() }
      })
    )
    try {
      await openDashboard(page, stub, { me: accountA, logins: [accountA, accountB] })
      await expect(page.getByText(organizationExample.organization).first()).toBeVisible()

      await page.getByRole('button', { name: en.common.logOut, exact: true }).click()
      await logInWith(page, adminB.email)
      await expect(
        page.getByRole('navigation', { name: 'Administration', exact: true })
      ).toBeVisible()
      await page.getByRole('link', { name: en.organization.summary, exact: true }).click()

      await expect(page.getByText('Colegio Norte').first()).toBeVisible()
      await expect(page.getByRole('table').getByText('Matemáticas B')).toBeVisible()
      await expect(page.getByText(organizationExample.organization)).toHaveCount(0)
    } finally {
      await stub.close()
    }
  })

  test('discards a late response from the previous account after a login change', async ({
    page
  }) => {
    const fake = fakeAdministration()
    const accountA = accountOf(fake, adminA.email)
    const accountB = accountOf(fake, adminB.email)
    const release = Promise.withResolvers<void>()
    const stub = await startStub(
      routeAdministration(fake, ({ url, authorization }) => {
        if (url !== dashboardUrl) return notFound
        if (authorization === `Bearer ${tokens[adminA.email]}`) {
          return { status: 200, body: settledBody(), waitFor: release.promise }
        }
        return {
          status: 200,
          body: settledBody((body) => {
            body.organization = 'Colegio Norte'
            body.courses[0].name = 'Matemáticas B'
          })
        }
      })
    )
    try {
      const session = await openDashboard(page, stub, {
        me: accountA,
        logins: [accountA, accountB]
      })
      await expect(page.getByRole('status')).toBeVisible()

      await page.getByRole('button', { name: en.common.logOut, exact: true }).click()
      await logInWith(page, adminB.email)
      await page.getByRole('link', { name: en.organization.summary, exact: true }).click()
      await expect(page.getByRole('table').getByText('Matemáticas B')).toBeVisible()

      const completedBefore = session.completed
      release.resolve()
      await expect.poll(() => session.completed).toBeGreaterThan(completedBefore)
      await expect(page.getByText(organizationExample.organization)).toHaveCount(0)
      await expect(page.getByRole('table').getByText('Matemáticas B')).toBeVisible()
    } finally {
      release.resolve()
      await stub.close()
    }
  })
})
