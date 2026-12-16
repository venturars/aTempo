import { resolve } from 'node:path'
import type { AddressInfo } from 'node:net'
import { expect, test, type Page } from '@playwright/test'
import { createServer, type InlineConfig, type ViteDevServer } from 'vite'
import electronConfig from '../electron.vite.config'
import { adminDemoAccount } from '../src/renderer/src/login/adminDemoAccount'
import { teacherDemoAccount } from '../src/renderer/src/login/teacherDemoAccount'
import type { AuthUser } from '../src/preload/auth'
import type { RouterRequest, RouterResponse } from '../src/preload/router'
import { FakeAdminServer } from './adminApiFake'

const adminEmail = 'admin@organizacion.test'
const organizationId = 'org-http'
let vite: ViteDevServer
let url: string

test.beforeAll(async () => {
  const renderer = (electronConfig as { renderer: InlineConfig }).renderer
  vite = await createServer({
    ...renderer,
    configFile: false,
    root: resolve('src/renderer'),
    server: { ...renderer.server, host: '127.0.0.1', port: 0 }
  })
  await vite.listen()
  url = `http://127.0.0.1:${(vite.httpServer?.address() as AddressInfo).port}/`
})

test.afterAll(async () => {
  await vite?.close()
})

function response(status: number, body: unknown = null): RouterResponse {
  return { kind: 'response', status, statusText: '', body }
}

class AdminRouter {
  directory = new FakeAdminServer()
  signedIn = false
  loginCount = 0
  dropBatchResponse = false
  // Guarda el siguiente alta única y pierde su respuesta.
  dropSessionResponse = false
  dropInvitationRetryResponse = false
  // Lecturas de Hoy recibidas: cada una la vuelve a pedir la API.
  todayReads = 0
  // Mientras es true, leer la identidad falla sin que la sesión caduque.
  failIdentityRead = false
  // Con true, Hoy recibe una lista vacía; si no, la API no conoce esa ruta, como antes de estas pruebas.
  todayEmpty = false
  // Retiene la respuesta de la siguiente lectura de Hoy hasta que el test la libera.
  holdTodayRead?: () => Promise<void>
  beforeIdentityRead?: () => Promise<void>

  constructor(
    private readonly email = adminEmail,
    private readonly demoAccount = false
  ) {
    this.directory.courses = []
    this.directory.sessions = []
    this.directory.organization = {
      ...this.directory.organization,
      id: organizationId,
      name: 'Organización HTTP'
    }
    this.directory.people = this.directory.people.map((person, index) => ({
      ...person,
      organization_id: organizationId,
      email: index === 0 ? this.email : person.email
    }))
  }

  handle({ method, path, body, idempotencyKey }: RouterRequest): RouterResponse {
    if (!this.signedIn) return response(401)
    // La API conoce los avisos de la clase: sin ellos, el panel de Hoy mostraría un segundo «Reintentar».
    if (method === 'GET' && /^\/courses\/[^/]+\/notices$/.test(path)) return response(200, [])
    if (method === 'GET' && path.startsWith('/sessions?date=')) {
      this.todayReads += 1
      if (this.todayEmpty) return response(200, [])
    }
    const result = this.directory.handle(method, path, body, idempotencyKey)
    if (method === 'POST' && path.endsWith('/sessions/batch') && this.dropBatchResponse) {
      this.dropBatchResponse = false
      return { kind: 'no-response', reason: 'network' }
    }
    if (method === 'POST' && path.endsWith('/sessions') && this.dropSessionResponse) {
      this.dropSessionResponse = false
      return { kind: 'no-response', reason: 'network' }
    }
    if (
      method === 'POST' &&
      path.endsWith('/invitation/retry') &&
      this.dropInvitationRetryResponse
    ) {
      this.dropInvitationRetryResponse = false
      return { kind: 'no-response', reason: 'network' }
    }
    return response(result.status, result.json)
  }

  async install(page: Page, configured = true): Promise<void> {
    const identity = (): AuthUser | null => {
      const person = this.directory.sessionPerson(this.email)
      if (!this.signedIn || !person) return null
      return { email: this.email, person, ...(this.demoAccount ? { demoAccount: true } : {}) }
    }
    await page.exposeFunction('desktopReadUser', async () => {
      if (this.failIdentityRead) throw new Error('UNAVAILABLE')
      await this.beforeIdentityRead?.()
      return identity()
    })
    await page.exposeFunction('desktopLogin', ({ email }: { email: string }) => {
      if (email !== this.email) throw new Error('INVALID_CREDENTIALS')
      this.loginCount += 1
      this.signedIn = true
      return identity()
    })
    await page.exposeFunction('desktopLogout', () => {
      this.signedIn = false
    })
    await page.exposeFunction('desktopRequest', async (request: RouterRequest) => {
      // La respuesta se toma antes de la espera, como la de la API en el momento de contestar.
      const result = this.handle(request)
      const hold = this.holdTodayRead
      if (hold && request.method === 'GET' && request.path.startsWith('/sessions?date=')) {
        this.holdTodayRead = undefined
        await hold()
      }
      return result
    })
    await page.addInitScript((configured) => {
      const bridge = window as unknown as Record<string, unknown>
      bridge.api = {
        auth: {
          isConfigured: async () => configured,
          login: bridge.desktopLogin,
          me: bridge.desktopReadUser,
          logout: bridge.desktopLogout
        },
        router: { request: bridge.desktopRequest }
      }
    }, configured)
  }
}

async function login(page: Page, email = adminEmail): Promise<void> {
  await page.getByLabel('Correo', { exact: true }).fill(email)
  await page.getByLabel('Contraseña', { exact: true }).fill('test-password')
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
}

test('loads the authorized directory, retries HTTP writes, and restores server data in Electron', async ({
  page
}) => {
  const router = new AdminRouter()
  router.directory.nextFailure = { status: 503, message: 'Unavailable' }
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page)
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByRole('button', { name: 'Reintentar' }).click()
  await expect(page.getByText('Organización HTTP', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Invitar persona', exact: true }).click()
  await page.getByLabel('Nombre', { exact: true }).fill('Persona')
  await page.getByLabel('Apellidos', { exact: true }).fill('Temporal')
  await page.getByLabel('Documento de identidad', { exact: true }).fill('Y0000008')
  await page.getByLabel('Correo', { exact: true }).fill('temporal@organizacion.test')
  await page.getByLabel('Rol', { exact: true }).selectOption('student')
  await page.getByRole('button', { name: 'Preparar invitación', exact: true }).click()
  await page.getByRole('button', { name: 'Editar Persona Temporal', exact: true }).click()
  await page.getByLabel('Apellidos', { exact: true }).fill('Editada')
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(
    page.getByRole('button', { name: 'Editar Persona Editada', exact: true })
  ).toBeVisible()
  expect(router.directory.sessionPerson('temporal@organizacion.test')?.last_name).toBe('Editada')
  await page.getByRole('button', { name: 'Eliminar Persona Editada', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Eliminar', exact: true }).click()
  await expect(page.getByText('Persona Editada', { exact: true })).toHaveCount(0)
  expect(router.directory.sessionPerson('temporal@organizacion.test')).toBeNull()
  await page.getByRole('link', { name: 'Cursos', exact: true }).first().click()
  await page.getByRole('button', { name: 'Crear curso' }).click()
  await page.getByLabel('Nombre del curso').fill('Curso conectado')
  await page.getByLabel('Profesor', { exact: true }).selectOption('person-admin')
  await page.getByRole('checkbox', { name: 'Ana López' }).check()
  router.directory.nextFailure = { status: 503, message: 'Unavailable' }
  await page.getByRole('button', { name: 'Guardar curso' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(router.directory.courses).toHaveLength(0)
  await page.getByRole('button', { name: 'Guardar curso' }).click()
  await expect(page).toHaveURL(/\/admin\/courses\/course-1$/)
  expect(router.directory.courses[0]).toMatchObject({
    teacher_id: 'person-admin',
    student_ids: ['person-student-ana']
  })
  await page.getByRole('link', { name: 'Mis clases', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Curso conectado' })).toBeVisible()
  await page.getByRole('link', { name: 'Cursos', exact: true }).click()
  await page.getByRole('link', { name: 'Curso conectado' }).click()
  await page.getByRole('button', { name: 'Programar sesión' }).click()
  await page.getByRole('radio', { name: 'Semanal' }).check()
  await page.locator('#session-date').fill('2026-12-07')
  await page.locator('#session-end-date').fill('2026-12-14')
  await page.getByRole('checkbox', { name: 'Lunes' }).check()
  await page.getByLabel('Aula', { exact: true }).fill('Aula HTTP')
  router.dropBatchResponse = true
  await page.getByRole('button', { name: 'Guardar sesiones' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  const committedSessions = router.directory.sessions.map(({ id }) => id)
  expect(committedSessions).toHaveLength(2)
  await page.getByRole('button', { name: 'Guardar sesiones' }).click()
  await expect(page.getByRole('cell', { name: 'Aula HTTP' })).toHaveCount(2)
  expect(router.directory.sessions.map(({ id }) => id)).toEqual(committedSessions)
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
  await login(page)
  await page.getByRole('link', { name: 'Mis clases', exact: true }).click()
  await page.getByRole('link', { name: 'Curso conectado' }).click()
  await expect(page.getByRole('cell', { name: 'Aula HTTP' })).toHaveCount(2)
  await page.getByRole('link', { name: 'Cursos', exact: true }).first().click()
  await page.getByRole('link', { name: 'Curso conectado' }).click()
  await expect(page.getByRole('cell', { name: 'Aula HTTP' })).toHaveCount(2)
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  await page.getByRole('row').filter({ hasText: 'Aula HTTP' }).first().getByRole('link').click()
  await expect(page.locator('dd').filter({ hasText: /^Ventura Rodríguez$/ })).toBeVisible()
  await page.getByRole('button', { name: 'Editar sesión' }).click()
  await page.getByLabel('Aula', { exact: true }).fill('Aula actualizada')
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(page.getByRole('button', { name: 'Editar sesión' })).toBeVisible()
  expect(router.directory.sessions[0].room).toBe('Aula actualizada')
  await page.getByRole('button', { name: 'Eliminar sesión' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Eliminar', exact: true }).click()
  await expect(page.getByRole('cell', { name: 'Aula HTTP' })).toHaveCount(1)
  await page.reload()
  await expect(page.getByRole('cell', { name: 'Aula HTTP' })).toHaveCount(1)
  await page.getByRole('button', { name: 'Editar curso' }).click()
  await page.getByLabel('Nombre del curso', { exact: true }).fill('Edición sin credenciales')
  router.signedIn = false
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
  await login(page)
  await page.getByRole('link', { name: 'Cursos', exact: true }).first().click()
  await page.getByRole('link', { name: 'Curso conectado' }).click()
  await page.getByRole('button', { name: 'Eliminar curso' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Eliminar', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Curso conectado' })).toHaveCount(0)
  expect(router.directory.courses).toHaveLength(0)
  expect(router.directory.sessions).toHaveLength(0)
})

test('recovers a lost invitation retry response in Electron without a second send', async ({
  page
}) => {
  const router = new AdminRouter()
  const person = router.directory.people[2]
  person.invitation_status = 'pending'
  person.invitation_delivery_status = 'unsent'
  router.dropInvitationRetryResponse = true
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page)
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()

  const row = page.getByRole('row').filter({ hasText: person.email })
  await expect(row.getByRole('status')).toHaveText(/Correo sin enviar/i)
  const start = router.directory.requests.length
  await row.getByRole('button', { name: /reintentar envío a Ana López/i }).click()
  await expect(row.getByRole('status')).toHaveText(/Correo enviado/i)
  await expect(row).toContainText('Invitación pendiente')
  const peoplePath = `/organizations/${organizationId}/people`
  expect(router.directory.requests.slice(start)).toEqual([
    { method: 'POST', path: `${peoplePath}/${person.id}/invitation/retry`, body: undefined },
    { method: 'GET', path: peoplePath, body: undefined }
  ])
  expect(router.directory.people.filter((entry) => entry.email === person.email)).toEqual([person])
})

test('preserves a concurrent enrollment and shows both saved teachers to the secondary teacher', async ({
  page
}) => {
  const router = new AdminRouter()
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page)
  await page.getByRole('link', { name: 'Cursos', exact: true }).first().click()
  await page.getByRole('button', { name: 'Crear curso', exact: true }).click()
  const courseName = page.getByLabel('Nombre del curso', { exact: true })
  await courseName.fill('Curso compartido')
  await page.getByLabel('Profesor', { exact: true }).selectOption('person-teacher')
  const secondary = page
    .getByRole('group', { name: 'Otros profesores' })
    .getByRole('checkbox', { name: 'Ventura Rodríguez' })
  await secondary.check()
  await page.getByRole('checkbox', { name: 'Ana López', exact: true }).check()
  await page.getByRole('button', { name: 'Guardar curso', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Curso compartido')
  const course = router.directory.courses[0]
  const teachers = ['person-teacher', 'person-admin']
  expect(course).toMatchObject({ teacher_id: teachers[0], teacher_ids: teachers })

  await page.getByRole('button', { name: 'Editar curso', exact: true }).click()
  await expect(secondary).toBeChecked()
  const luis = page.getByRole('checkbox', { name: 'Luis Martín', exact: true })
  await expect(luis).not.toBeChecked()
  const coursePath = `/organizations/${organizationId}/courses/${course.id}`
  const planningPath = `${coursePath}?view=planning`
  const students = ['person-student-ana', 'person-student-luis']
  expect(
    router.directory.handle('PATCH', planningPath, { version: 1, student_ids: students }).status
  ).toBe(200)
  const writesBeforeRename = router.directory.requests.length
  await courseName.fill('Curso actualizado')
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Curso actualizado')
  expect(router.directory.requests.slice(writesBeforeRename)).toEqual([
    { method: 'PATCH', path: planningPath, body: { version: 1, name: 'Curso actualizado' } },
    { method: 'GET', path: planningPath, body: undefined },
    { method: 'PATCH', path: planningPath, body: { version: 2, name: 'Curso actualizado' } }
  ])
  expect(router.directory.courses[0]).toMatchObject({
    teacher_ids: teachers,
    student_ids: students
  })

  await page.getByRole('button', { name: 'Editar curso', exact: true }).click()
  await expect(luis).toBeChecked()
  await page.getByRole('checkbox', { name: 'Ana López', exact: true }).uncheck()
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(page.getByRole('form', { name: 'Editar curso' })).toHaveCount(0)
  expect(router.directory.requests.at(-1)).toEqual({
    method: 'PATCH',
    path: planningPath,
    body: { version: 3, student_ids: ['person-student-luis'] }
  })
  expect(
    router.directory.handle('POST', `${coursePath}/sessions`, {
      date: '2026-12-07',
      starts_at: '09:00',
      ends_at: '11:00',
      room: 'Aula compartida'
    }).status
  ).toBe(201)

  await page.reload()
  const teacherNames = 'Lucía García, Ventura Rodríguez'
  await expect(page.getByText(`Profesores: ${teacherNames}`, { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Cursos', exact: true }).first().click()
  const row = page.getByRole('row').filter({ hasText: 'Curso actualizado' })
  await expect(row.getByRole('cell', { name: teacherNames, exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Mis clases', exact: true }).click()
  await expect(row.getByRole('cell', { name: teacherNames, exact: true })).toBeVisible()
  await row.getByRole('link', { name: 'Curso actualizado', exact: true }).click()
  await expect(page.getByText(`Profesores: ${teacherNames}`, { exact: true })).toBeVisible()
  await page.getByRole('table', { name: 'Sesiones del curso' }).getByRole('link').click()
  await expect(page.locator('dd').filter({ hasText: teacherNames })).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'Luis Martín' })).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'Ana López' })).toHaveCount(0)
})

test('keeps Today as the entry point when the demo teacher also administers an organization', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email, true)
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)

  await login(page, teacherDemoAccount.email)
  await expect(page).toHaveURL(/\/teacher\/panel$/)

  const accountMenu = page.locator('summary').filter({ hasText: teacherDemoAccount.name })
  const administration = page.getByRole('button', { name: 'Administración', exact: true })
  const backToToday = page.getByRole('link', { name: 'Volver a Hoy' })
  await accountMenu.click()
  await administration.click()
  await expect(page.getByText('Organización HTTP', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByRole('row')).toHaveCount(5)
  await expect(page.getByRole('button', { name: 'Cerrar sesión', exact: true })).toHaveCount(1)
  await backToToday.click()
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  expect(router.loginCount).toBe(1)
  expect(router.signedIn).toBe(true)

  await page.goto(`${url}?apiTransport=http`)
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await accountMenu.click()
  await administration.click()
  await expect(backToToday).toBeVisible()
  await backToToday.click()
  expect(router.loginCount).toBe(1)

  await accountMenu.click()
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
  router.directory.organization.name = 'Organización tras entrar'
  await login(page, teacherDemoAccount.email)
  await accountMenu.click()
  await administration.click()
  await expect(page.getByText('Organización tras entrar', { exact: true })).toBeVisible()
})

test('opens the real teacher account for the demo address without the demo marker', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  router.directory.people[0].roles = ['teacher']
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await expect(page.getByRole('heading', { name: 'Panel docente' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Administración', exact: true })).toHaveCount(0)
  expect(router.todayReads).toBe(0)
})

test('a directory denial hides records during the role check and returns the dual account to Today', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email, true)
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  const accountMenu = page.locator('summary').filter({ hasText: teacherDemoAccount.name })
  const administration = page.getByRole('button', { name: 'Administración', exact: true })
  const navigation = page.getByRole('navigation', { name: 'Administración', exact: true })
  await accountMenu.click()
  await administration.click()
  await navigation.getByRole('link', { name: 'Personas', exact: true }).click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Editar Ana López', exact: true }).click()

  const identityStarted = Promise.withResolvers<void>()
  const releaseIdentity = Promise.withResolvers<void>()
  router.beforeIdentityRead = async () => {
    identityStarted.resolve()
    await releaseIdentity.promise
  }
  try {
    router.directory.nextFailure = { status: 403, message: 'Forbidden' }
    await page.getByRole('button', { name: 'Guardar cambios' }).click()
    await identityStarted.promise
    await expect(navigation).toHaveCount(0)
    await expect(page.getByText('Organización HTTP', { exact: true })).toHaveCount(0)
    await expect(page.getByLabel('Nombre', { exact: true })).toHaveCount(0)
    router.directory.people[0].roles = ['teacher']
  } finally {
    releaseIdentity.resolve()
  }

  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await accountMenu.click()
  await expect(administration).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Cerrar sesión', exact: true })).toBeVisible()
  expect(router.loginCount).toBe(1)
  expect(router.signedIn).toBe(true)
})

test('loads the four demo people without the admin HTTP bridge', async ({ page }) => {
  const router = new AdminRouter()
  await router.install(page, false)
  await page.goto(url)
  await page.getByLabel('Correo', { exact: true }).fill(adminDemoAccount.email)
  await page.getByLabel('Contraseña', { exact: true }).fill(adminDemoAccount.password)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page.getByText('Neoland', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByRole('row')).toHaveCount(5)
  expect(router.directory.requests).toHaveLength(0)
})

test('a reentry into Administración shows no cached directory until the identity is confirmed', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email, true)
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  const accountMenu = page.locator('summary').filter({ hasText: teacherDemoAccount.name })
  const administration = page.getByRole('button', { name: 'Administración', exact: true })
  await accountMenu.click()
  await administration.click()
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Volver a Hoy' }).click()
  await expect(page).toHaveURL(/\/teacher\/panel$/)

  const identityStarted = Promise.withResolvers<void>()
  const releaseIdentity = Promise.withResolvers<void>()
  router.beforeIdentityRead = async () => {
    identityStarted.resolve()
    await releaseIdentity.promise
  }
  try {
    await accountMenu.click()
    await administration.click()
    await identityStarted.promise
    await expect(page.getByText('Ana López', { exact: true })).toHaveCount(0)
    await expect(page.getByText('Organización HTTP', { exact: true })).toHaveCount(0)
  } finally {
    releaseIdentity.resolve()
  }
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  expect(router.loginCount).toBe(1)
})

test('a reentry after losing the role returns the dual account to Today with its session', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email, true)
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  const accountMenu = page.locator('summary').filter({ hasText: teacherDemoAccount.name })
  const administration = page.getByRole('button', { name: 'Administración', exact: true })
  await accountMenu.click()
  await administration.click()
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Volver a Hoy' }).click()
  await expect(page).toHaveURL(/\/teacher\/panel$/)

  router.directory.people[0].roles = ['teacher']
  await accountMenu.click()
  await administration.click()
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await expect(page.getByText('Ana López', { exact: true })).toHaveCount(0)
  await accountMenu.click()
  await expect(administration).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Cerrar sesión', exact: true })).toBeVisible()
  expect(router.loginCount).toBe(1)
  expect(router.signedIn).toBe(true)
})

test('a first opening after losing the role removes the administration action without showing records', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email, true)
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  router.directory.people[0].roles = ['teacher']
  const accountMenu = page.locator('summary').filter({ hasText: teacherDemoAccount.name })
  await accountMenu.click()
  const readsBeforeOpening = router.directory.requests.length
  await page.getByRole('button', { name: 'Administración', exact: true }).click()
  const directoryReadsAfterOpening = router.directory.requests
    .slice(readsBeforeOpening)
    .filter(({ method, path }) => method === 'GET' && path.startsWith('/organizations/'))
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await expect(page.getByText('Ana López', { exact: true })).toHaveCount(0)
  await accountMenu.click()
  await expect(page.getByRole('button', { name: 'Administración', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Cerrar sesión', exact: true })).toBeVisible()
  expect(directoryReadsAfterOpening).toEqual([])
})

test('a lost single-session response is recovered when the same submission is sent again', async ({
  page
}) => {
  const router = new AdminRouter()
  router.directory.courses = [
    {
      id: 'course-1',
      organization_id: organizationId,
      name: 'Curso sembrado',
      teacher_id: 'person-admin',
      student_ids: [],
      version: 1
    }
  ]
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page)
  await page.getByRole('link', { name: 'Cursos', exact: true }).first().click()
  await page.getByRole('link', { name: 'Curso sembrado' }).click()
  await page.getByRole('button', { name: 'Programar sesión' }).click()
  await page.locator('#session-date').fill('2026-12-07')
  await page.getByLabel('Aula', { exact: true }).fill('Aula perdida')
  router.dropSessionResponse = true
  await page.getByRole('button', { name: 'Guardar sesión', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(router.directory.sessions).toHaveLength(1)

  await page.getByRole('button', { name: 'Guardar sesión', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/sessions\/session-1$/)
  expect(router.directory.sessions).toHaveLength(1)
  expect(router.directory.sessions[0]).toMatchObject({ room: 'Aula perdida', date: '2026-12-07' })
})

test('an expired session confirmed in Today clears the renderer session and the cached directory before login', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email, true)
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  const accountMenu = page.locator('summary').filter({ hasText: teacherDemoAccount.name })
  const administration = page.getByRole('button', { name: 'Administración', exact: true })
  await accountMenu.click()
  await administration.click()
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Volver a Hoy' }).click()
  await expect(page).toHaveURL(/\/teacher\/panel$/)

  // Hoy pide sus datos con la sesión ya caducada: la API responde 401.
  router.signedIn = false
  await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cerrar sesión', exact: true })).toHaveCount(0)

  const readsBeforeLogin = router.directory.requests.length
  await login(page, teacherDemoAccount.email)
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await accountMenu.click()
  await administration.click()
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  const directoryReads = router.directory.requests
    .slice(readsBeforeLogin)
    .filter(({ method, path }) => method === 'GET' && path.startsWith('/organizations/'))
  expect(directoryReads.length).toBeGreaterThan(0)
  expect(router.loginCount).toBe(2)
})

const noClassesToday = 'No tienes clases hoy.'

async function openAdministrationFromToday(page: Page, account: string): Promise<void> {
  await page.locator('summary').filter({ hasText: account }).click()
  await page.getByRole('button', { name: 'Administración', exact: true }).click()
}

test('signing out from Administración and signing back in reads Today again from the API', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email, true)
  router.todayEmpty = true
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await expect(page.getByText(noClassesToday, { exact: true })).toBeVisible()
  const readsBeforeSignOut = router.todayReads

  await openAdministrationFromToday(page, teacherDemoAccount.name)
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()

  await login(page, teacherDemoAccount.email)
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await expect(page.getByText(noClassesToday, { exact: true })).toBeVisible()
  expect(router.todayReads).toBeGreaterThan(readsBeforeSignOut)
  expect(router.loginCount).toBe(2)
})

test('an expired session confirmed in Administración returns to login and Today is read again after signing in', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email, true)
  router.todayEmpty = true
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await expect(page.getByText(noClassesToday, { exact: true })).toBeVisible()
  const readsBeforeExpiry = router.todayReads

  await openAdministrationFromToday(page, teacherDemoAccount.name)
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await page.getByRole('button', { name: 'Editar Ana López', exact: true }).click()
  await page.getByLabel('Apellidos', { exact: true }).fill('Caducada')
  // La escritura de Administración recibe 401: la sesión ha caducado.
  router.signedIn = false
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()

  await login(page, teacherDemoAccount.email)
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await expect(page.getByText(noClassesToday, { exact: true })).toBeVisible()
  expect(router.todayReads).toBeGreaterThan(readsBeforeExpiry)
  expect(router.loginCount).toBe(2)
})

test('a failed identity read on reentry shows no records, keeps the session, and Reintentar shows the directory again', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email, true)
  router.todayEmpty = true
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await openAdministrationFromToday(page, teacherDemoAccount.name)
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Volver a Hoy' }).click()
  await expect(page).toHaveURL(/\/teacher\/panel$/)

  router.failIdentityRead = true
  await openAdministrationFromToday(page, teacherDemoAccount.name)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByText('Ana López', { exact: true })).toHaveCount(0)
  expect(router.signedIn).toBe(true)

  await page.getByRole('link', { name: 'Volver a Hoy' }).click()
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await expect(page.getByText(noClassesToday, { exact: true })).toBeVisible()

  await openAdministrationFromToday(page, teacherDemoAccount.name)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByText('Ana López', { exact: true })).toHaveCount(0)

  router.failIdentityRead = false
  await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
  await expect(page.getByText('Organización HTTP', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  expect(router.signedIn).toBe(true)
  expect(router.loginCount).toBe(1)
})

test('a session restored while Today is still loading makes Today read again and show its content', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email, true)
  router.todayEmpty = true
  router.signedIn = true
  const todayStarted = Promise.withResolvers<void>()
  const releaseToday = Promise.withResolvers<void>()
  router.holdTodayRead = async () => {
    todayStarted.resolve()
    await releaseToday.promise
  }
  // La sesión se restaura después de que Hoy pida su primera lectura.
  router.beforeIdentityRead = () => todayStarted.promise
  await router.install(page)
  await page.goto(`${url}?apiTransport=http#/teacher/panel`)
  await expect(page).toHaveURL(/\/teacher\/panel$/)

  await page.locator('summary').filter({ hasText: teacherDemoAccount.name }).click()
  await expect(page.getByRole('button', { name: 'Administración', exact: true })).toBeVisible()
  releaseToday.resolve()

  await expect(page.getByText(noClassesToday, { exact: true })).toBeVisible()
  expect(router.todayReads).toBeGreaterThanOrEqual(2)
  expect(router.loginCount).toBe(0)
})
