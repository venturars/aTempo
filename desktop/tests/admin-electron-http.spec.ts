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
const teacherDisplayName = 'Ventura Rodríguez'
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
  // Lecturas de Hoy recibidas: cada una la vuelve a pedir la API.
  todayReads = 0
  // Mientras es true, leer la identidad falla sin que la sesión caduque.
  failIdentityRead = false
  // Con true, Hoy recibe una lista vacía; si no, la API no conoce esa ruta, como antes de estas pruebas.
  todayEmpty = false
  beforeIdentityRead?: () => Promise<void>
  holdTodayRead?: () => Promise<void>
  holdNoticesRead?: () => Promise<void>
  todayHandler?: (request: RouterRequest) => RouterResponse | undefined

  constructor(
    public email = adminEmail,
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
      email: index === 0 ? this.email : person.email,
      roles:
        index === 0 && this.email !== teacherDemoAccount.email
          ? person.roles.filter((role) => role !== 'teacher')
          : person.roles
    }))
  }

  handle({ method, path, body, idempotencyKey }: RouterRequest): RouterResponse {
    if (!this.signedIn) return response(401)
    const todayResponse = this.todayHandler?.({ method, path, body, idempotencyKey })
    if (todayResponse !== undefined) return todayResponse
    // La API conoce los avisos de la clase: sin ellos, el panel de Hoy mostraría un segundo «Reintentar».
    if (method === 'GET' && /^\/courses\/[^/]+\/notices$/.test(path)) return response(200, [])
    if (method === 'GET' && path === '/sessions') {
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
    return response(result.status, result.json)
  }

  async install(page: Page, configured = true): Promise<void> {
    const identity = (): AuthUser | null => {
      const person = this.directory.sessionPerson(this.email)
      if (!this.signedIn) return null
      if (this.demoAccount && !person) return { email: this.email, person: null, demoAccount: true }
      if (!person) return null
      return { email: this.email, person }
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
      const result = this.handle(request)
      const hold = this.holdTodayRead
      if (hold && request.method === 'GET' && request.path.startsWith('/sessions')) {
        this.holdTodayRead = undefined
        await hold()
      }
      const holdNotices = this.holdNoticesRead
      if (holdNotices && request.method === 'GET' && request.path.endsWith('/notices')) {
        this.holdNoticesRead = undefined
        await holdNotices()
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

async function openTeacherAdministration(page: Page): Promise<void> {
  await page.locator('summary').filter({ hasText: teacherDisplayName }).click()
  await page.getByRole('button', { name: 'Administración', exact: true }).click()
}

test('loads the authorized directory, retries HTTP writes, and restores server data in Electron', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await expect(page.getByRole('navigation', { name: 'Secciones' })).toBeVisible()
  router.directory.nextFailure = { status: 503, message: 'Unavailable' }
  await openTeacherAdministration(page)
  const main = page.getByRole('main')
  await expect(main.getByRole('alert')).toBeVisible()
  await main.getByRole('button', { name: 'Reintentar' }).click()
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
  await login(page, teacherDemoAccount.email)
  await openTeacherAdministration(page)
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
  await login(page, teacherDemoAccount.email)
  await openTeacherAdministration(page)
  await page.getByRole('link', { name: 'Cursos', exact: true }).first().click()
  await page.getByRole('link', { name: 'Curso conectado' }).click()
  await page.getByRole('button', { name: 'Eliminar curso' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Eliminar', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Curso conectado' })).toHaveCount(0)
  expect(router.directory.courses).toHaveLength(0)
  expect(router.directory.sessions).toHaveLength(0)
})

test('preserves a concurrent enrollment and shows both saved teachers to the secondary teacher', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await openTeacherAdministration(page)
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

const noClassesToday = 'No tienes sesiones asignadas.'

test('opens administration for the active dual-role person at the demo address', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  router.todayEmpty = true
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await expect(page.getByText(noClassesToday, { exact: true })).toBeVisible()

  const accountMenu = page.locator('summary').filter({ hasText: teacherDisplayName })
  const administration = page.getByRole('button', { name: 'Administración', exact: true })
  const backToToday = page.getByRole('link', { name: 'Volver a Hoy' })
  await accountMenu.click()
  await administration.click()
  await expect(page.getByText('Organización HTTP', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByRole('row')).toHaveCount(5)
  await backToToday.click()
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await expect(page.getByText(noClassesToday, { exact: true })).toBeVisible()
  await accountMenu.click()
  await administration.click()
  await expect(page.getByText('Organización HTTP', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Organización HTTP', { exact: true })).toBeVisible()
  expect(router.loginCount).toBe(1)
  expect(router.signedIn).toBe(true)
})

test('opens Today for the demo identity without a person', async ({ page }) => {
  const router = new AdminRouter(teacherDemoAccount.email, true)
  router.directory.people = router.directory.people.filter(
    (person) => person.email !== teacherDemoAccount.email
  )
  router.todayEmpty = true
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await page.locator('summary').filter({ hasText: teacherDisplayName }).click()
  await expect(page.getByRole('button', { name: 'Administración', exact: true })).toHaveCount(0)
})

test('opens the real teacher account for the demo address without the demo marker', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  router.directory.people[0].roles = ['teacher']
  router.todayEmpty = true
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await expect(page.getByText('No tienes clases hoy.', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Administración', exact: true })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Avisos de la clase' })).toHaveCount(0)
  expect(router.todayReads).toBeGreaterThan(0)
})

test('real teacher uses assigned session and roster without demo controls', async ({ page }) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  router.directory.people[0].roles = ['teacher']
  const requests: string[] = []
  let noticeReads = 0
  let allowNotices = false
  const session = {
    id: 'real-session',
    courseId: 'real-course',
    courseName: 'Curso propio',
    startsAt: new Date().toISOString(),
    endsAt: new Date(Date.now() + 3600000).toISOString(),
    room: 'Aula propia',
    state: 'scheduled',
    lateMinutes: 10
  }
  router.todayHandler = ({ method, path }) => {
    requests.push(`${method} ${path}`)
    if (method === 'GET' && path.startsWith('/sessions?date=')) return response(200, [session])
    if (method === 'GET' && path === '/sessions/real-session') return response(200, session)
    if (method === 'GET' && path === '/courses/real-course/notices') {
      noticeReads += 1
      if (!allowNotices) return response(503)
      return response(200, [
        {
          id: 'real-notice',
          courseName: 'Curso propio',
          studentName: 'Alumna Propia',
          kind: 'absence',
          date: new Date().toISOString().slice(0, 10),
          arrivalTime: null,
          reason: 'Aviso real',
          createdAt: new Date().toISOString()
        }
      ])
    }
    if (method === 'GET' && path === '/courses/real-course/students')
      return response(200, [
        { studentId: 'real-student', name: 'Alumna Propia', email: 'alumna@example.test' }
      ])
    if (method === 'GET' && path === '/sessions/real-session/attendances') return response(200, [])
    if (method === 'POST' && path === '/sessions/real-session/open') {
      session.state = 'open'
      return response(200, session)
    }
    if (method === 'GET' && path === '/sessions/real-session/check-in-code')
      return response(200, {
        code: '123456',
        expiresAt: new Date(Date.now() + 600000).toISOString()
      })
    return undefined
  }
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await expect(page.getByText('Curso propio', { exact: true })).toBeVisible()
  await expect(page.getByText('Alumna Propia', { exact: true })).toBeVisible()
  const notices = page.getByRole('region', { name: 'Avisos de la clase' })
  await expect(notices.getByRole('alert')).toBeVisible()
  allowNotices = true
  await notices.getByRole('button', { name: 'Reintentar' }).click()
  await expect(notices.getByText('Aviso real')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect.poll(() => noticeReads).toBeGreaterThanOrEqual(3)
  expect(requests).not.toContain('GET /courses/course-ai-engineering/notices')
  await expect(page.getByText('AI Engineering')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Sesiones', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Abrir lista' }).click()
  await expect.poll(() => requests).toContain('POST /sessions/real-session/open')
  await expect.poll(() => requests).toContain('GET /sessions/real-session/check-in-code')
  await expect(page.getByText('123456', { exact: true })).toBeVisible()
  await expect(page.locator('.class-qr')).toHaveCount(0)
})

test('teacher switches between assigned sessions and their course data', async ({ page }) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  router.directory.people[0].roles = ['teacher']
  const now = Date.now()
  const sessions = ['primero', 'segundo'].map((name, index) => ({
    id: `session-${name}`,
    courseId: `course-${name}`,
    courseName: `Curso ${name}`,
    startsAt: new Date(now + index * 3600000).toISOString(),
    endsAt: new Date(now + (index + 1) * 3600000).toISOString(),
    room: 'Aula',
    state: 'scheduled',
    lateMinutes: 10
  }))
  router.todayHandler = ({ method, path }) => {
    if (method === 'GET' && path.startsWith('/sessions?date=')) return response(200, sessions)
    for (const [index, session] of sessions.entries()) {
      const name = index === 0 ? 'primero' : 'segundo'
      if (method === 'GET' && path === `/sessions/${session.id}`) return response(200, session)
      if (method === 'POST' && path === `/sessions/${session.id}/open`) {
        session.state = 'open'
        return response(200, session)
      }
      if (method === 'POST' && path === `/sessions/${session.id}/close`) {
        session.state = 'closed'
        return response(200, session)
      }
      if (method === 'GET' && path === `/courses/${session.courseId}/students`)
        return response(200, [
          { studentId: name, name: `Alumno ${name}`, email: `${name}@example.test` }
        ])
      if (method === 'GET' && path === `/sessions/${session.id}/attendances`)
        return response(200, [])
      if (method === 'GET' && path === `/sessions/${session.id}/check-in-code`)
        return response(200, {
          code: index === 0 ? '111111' : '222222',
          expiresAt: new Date(now + 600000).toISOString()
        })
      if (method === 'GET' && path === `/courses/${session.courseId}/notices`)
        return response(200, [
          {
            id: name,
            courseName: session.courseName,
            studentName: `Alumno ${name}`,
            kind: 'absence',
            date: new Date().toISOString().slice(0, 10),
            arrivalTime: null,
            reason: `Aviso ${name}`,
            createdAt: new Date().toISOString()
          }
        ])
    }
    return undefined
  }
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  const picker = page.getByRole('group', { name: 'Elegir una clase' })
  await expect(picker.getByRole('button', { name: /Curso primero/ })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect(picker.getByRole('button', { name: /Curso primero/ })).toContainText('Seleccionada')
  await expect(page.locator('table').getByText('Alumno primero', { exact: true })).toBeVisible()
  await expect(page.getByText('Aviso primero')).toBeVisible()
  await page.getByRole('button', { name: 'Abrir lista' }).click()
  await expect(page.getByText('111111', { exact: true })).toBeVisible()
  await picker.getByRole('button', { name: /Curso segundo/ }).click()
  await expect(picker.getByRole('button', { name: /Curso segundo/ })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect(picker.getByRole('button', { name: /Curso segundo/ })).toContainText('Seleccionada')
  await expect(picker.getByRole('button', { name: /Curso primero/ })).not.toContainText(
    'Seleccionada'
  )
  await expect(page.locator('table').getByText('Alumno segundo', { exact: true })).toBeVisible()
  await expect(page.getByText('Aviso segundo')).toBeVisible()
  await expect(page.getByText('Aviso primero')).toHaveCount(0)
  await expect(page.getByText('111111', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Abrir lista' }).click()
  await expect(page.getByText('222222', { exact: true })).toBeVisible()
  await picker.getByRole('button', { name: /Curso primero/ }).click()
  await expect(page.getByText('111111', { exact: true })).toBeVisible()
  await expect(page.getByText('222222', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Cerrar lista', exact: true }).click()
  await expect(picker.getByRole('button', { name: /Curso segundo/ })).toBeDisabled()
  await page.getByRole('dialog').getByRole('button', { name: 'Cerrar lista' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await picker.getByRole('button', { name: /Curso segundo/ }).click()
  await expect(page.getByText('222222', { exact: true })).toBeVisible()
})

test('switching sessions discards a late notice and retries the selected session', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  router.directory.people[0].roles = ['teacher']
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const completed = Promise.withResolvers<void>()
  router.holdNoticesRead = async () => {
    started.resolve()
    await release.promise
    completed.resolve()
  }
  const now = Date.now()
  const sessions = ['anterior', 'actual'].map((name, index) => ({
    id: `session-${name}`,
    courseId: `course-${name}`,
    courseName: `Curso ${name}`,
    startsAt: new Date(now + index * 3600000).toISOString(),
    endsAt: new Date(now + (index + 1) * 3600000).toISOString(),
    room: 'Aula',
    state: 'scheduled',
    lateMinutes: 10
  }))
  let failSelected = true
  router.todayHandler = ({ method, path }) => {
    if (method === 'GET' && path.startsWith('/sessions?date=')) return response(200, sessions)
    if (method === 'GET' && path === '/sessions/session-actual') {
      if (failSelected) {
        failSelected = false
        return response(503)
      }
      return response(200, sessions[1])
    }
    if (method === 'GET' && /\/courses\/course-(anterior|actual)\/students/.test(path))
      return response(200, [])
    if (method === 'GET' && /\/courses\/course-(anterior|actual)\/notices/.test(path)) {
      const name = path.includes('anterior') ? 'anterior' : 'actual'
      return response(200, [
        {
          id: name,
          courseName: `Curso ${name}`,
          studentName: 'Alumna',
          kind: 'absence',
          date: new Date().toISOString().slice(0, 10),
          arrivalTime: null,
          reason: `Aviso ${name}`,
          createdAt: new Date().toISOString()
        }
      ])
    }
    return undefined
  }
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  try {
    await login(page, teacherDemoAccount.email)
    await started.promise
    await page
      .getByRole('group', { name: 'Elegir una clase' })
      .getByRole('button', { name: /Curso actual/ })
      .click()
    await page.getByRole('button', { name: 'Reintentar' }).click()
    await expect(page.getByRole('heading', { name: 'Curso actual' })).toBeVisible()
    await expect(page.getByText('Aviso actual')).toBeVisible()
  } finally {
    release.resolve()
  }
  await completed.promise
  await page.waitForTimeout(150)
  await expect(page.getByText('Aviso anterior')).toHaveCount(0)
  await expect(page.getByText('Aviso actual')).toBeVisible()
})

test('real teacher can retry a failed Today request without showing demo data', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  router.directory.people[0].roles = ['teacher']
  let attempts = 0
  router.todayHandler = ({ method, path }) => {
    if (method === 'GET' && path.startsWith('/sessions?date=')) {
      attempts += 1
      return attempts === 1 ? response(503, { code: 'SERVICE_UNAVAILABLE' }) : response(200, [])
    }
    return undefined
  }
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await page.getByRole('button', { name: 'Reintentar' }).click()
  await expect(page.getByText('No tienes clases hoy.', { exact: true })).toBeVisible()
  await expect(page.getByText('AI Engineering')).toHaveCount(0)
  expect(attempts).toBe(2)
})

test('a late Today response from one real teacher cannot appear for another', async ({ page }) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  router.directory.people[0].roles = ['teacher']
  const readStarted = Promise.withResolvers<void>()
  const releaseRead = Promise.withResolvers<void>()
  const readCompleted = Promise.withResolvers<void>()
  router.holdTodayRead = async () => {
    readStarted.resolve()
    await releaseRead.promise
    readCompleted.resolve()
  }
  router.todayHandler = ({ method, path }) => {
    if (method === 'GET' && path.startsWith('/sessions?date=')) {
      return response(
        200,
        router.email === teacherDemoAccount.email
          ? [
              {
                id: 'old-session',
                courseId: 'old-course',
                courseName: 'Curso docente anterior',
                startsAt: new Date().toISOString(),
                endsAt: new Date(Date.now() + 3600000).toISOString(),
                room: 'Aula anterior',
                state: 'scheduled',
                lateMinutes: 10
              }
            ]
          : []
      )
    }
    return undefined
  }
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  try {
    await login(page, teacherDemoAccount.email)
    await readStarted.promise
    await page.locator('summary').filter({ hasText: 'Ventura Rodríguez' }).click()
    await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
    router.email = 'lucia@neoland.example'
    await login(page, router.email)
    await expect(page.getByText('No tienes clases hoy.', { exact: true })).toBeVisible()
  } finally {
    releaseRead.resolve()
  }
  await readCompleted.promise
  await page.waitForTimeout(150)
  await expect(page.getByText('Curso docente anterior')).toHaveCount(0)
  await expect(page.getByText('Aula anterior')).toHaveCount(0)
  await expect(page.getByText('No tienes clases hoy.', { exact: true })).toBeVisible()
})

test('a late notice from the previous teacher is not displayed after sign out', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  router.directory.people[0].roles = ['teacher']
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const completed = Promise.withResolvers<void>()
  router.holdNoticesRead = async () => {
    started.resolve()
    await release.promise
    completed.resolve()
  }
  router.todayHandler = ({ method, path }) => {
    if (method === 'GET' && path.startsWith('/sessions?date=')) {
      return response(
        200,
        router.email === teacherDemoAccount.email
          ? [
              {
                id: 'old-session',
                courseId: 'old-course',
                courseName: 'Curso anterior',
                startsAt: new Date().toISOString(),
                endsAt: new Date(Date.now() + 3600000).toISOString(),
                room: 'Aula',
                state: 'scheduled',
                lateMinutes: 10
              }
            ]
          : []
      )
    }
    if (path === '/courses/old-course/notices')
      return response(200, [
        {
          id: 'old-notice',
          courseName: 'Curso anterior',
          studentName: 'Alumna anterior',
          kind: 'absence',
          date: new Date().toISOString().slice(0, 10),
          arrivalTime: null,
          reason: 'Aviso anterior',
          createdAt: new Date().toISOString()
        }
      ])
    if (path === '/courses/old-course/students') return response(200, [])
    if (path === '/sessions/old-session/attendances') return response(200, [])
    return undefined
  }
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  try {
    await login(page, teacherDemoAccount.email)
    await started.promise
    await page.locator('summary').filter({ hasText: 'Ventura Rodríguez' }).click()
    await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
    router.email = 'lucia@neoland.example'
    await login(page, router.email)
    await expect(page.getByText('No tienes clases hoy.', { exact: true })).toBeVisible()
  } finally {
    release.resolve()
  }
  await completed.promise
  await expect(page.getByText('Aviso anterior')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Avisos de la clase' })).toHaveCount(0)
})

test('discards late notices when the selected course changes', async ({ page }) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  router.directory.people[0].roles = ['teacher']
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const completed = Promise.withResolvers<void>()
  router.holdNoticesRead = async () => {
    started.resolve()
    await release.promise
    completed.resolve()
  }
  const session = {
    id: 'real-session',
    courseId: 'old-course',
    courseName: 'Curso anterior',
    startsAt: new Date().toISOString(),
    endsAt: new Date(Date.now() + 3600000).toISOString(),
    room: 'Aula',
    state: 'scheduled',
    lateMinutes: 10
  }
  router.todayHandler = ({ method, path }) => {
    if (path.startsWith('/sessions?date=')) return response(200, [session])
    if (path === '/sessions/real-session/open') {
      session.courseId = 'new-course'
      session.courseName = 'Curso actual'
      session.state = 'open'
      return response(200, session)
    }
    if (path === '/sessions/real-session') return response(200, session)
    if (path === '/sessions/real-session/attendances' || /^\/courses\/[^/]+\/students$/.test(path))
      return response(200, [])
    if (path === '/sessions/real-session/check-in-code')
      return response(200, {
        code: '123456',
        expiresAt: new Date(Date.now() + 600000).toISOString()
      })
    if (method === 'GET' && /\/courses\/(old|new)-course\/notices/.test(path))
      return response(200, [
        {
          id: path,
          courseName: 'Curso',
          studentName: 'Alumno',
          kind: 'absence',
          date: new Date().toISOString().slice(0, 10),
          arrivalTime: null,
          reason: path.includes('old-course') ? 'Aviso antiguo' : 'Aviso actual',
          createdAt: new Date().toISOString()
        }
      ])
    return undefined
  }
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  try {
    await login(page, teacherDemoAccount.email)
    await started.promise
    await page.getByRole('button', { name: 'Abrir lista' }).click()
    await expect(page.getByText('Aviso actual')).toBeVisible()
  } finally {
    release.resolve()
  }
  await completed.promise
  await expect(page.getByText('Aviso antiguo')).toHaveCount(0)
  await expect(page.getByText('Aviso actual')).toBeVisible()
})

test('a directory denial hides records while the active administrator is rechecked', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  const accountMenu = page.locator('summary').filter({ hasText: teacherDisplayName })
  const administration = page.getByRole('button', { name: 'Administración', exact: true })
  const navigation = page.getByRole('navigation', { name: 'Administración', exact: true })
  await accountMenu.click()
  await administration.click()
  await navigation.getByRole('link', { name: 'Personas', exact: true }).click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Editar Ana López', exact: true }).click()
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  router.beforeIdentityRead = async () => {
    started.resolve()
    await release.promise
  }
  try {
    router.directory.nextFailure = { status: 403, message: 'Forbidden' }
    await page.getByRole('button', { name: 'Guardar cambios' }).click()
    await started.promise
    await expect(page.getByText('Ana López', { exact: true })).toHaveCount(0)
    router.directory.people[0].roles = ['teacher']
  } finally {
    release.resolve()
  }
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
  await expect(page.getByText('Organización HTTP', { exact: true })).toHaveCount(0)
  expect(router.signedIn).toBe(false)
  expect(router.loginCount).toBe(1)
})

test('loads the four demo people without the admin HTTP bridge', async ({ page }) => {
  const router = new AdminRouter()
  await router.install(page, false)
  await page.goto(`${url}?apiTransport=mock`)
  await page.getByLabel('Correo', { exact: true }).fill(adminDemoAccount.email)
  await page.getByLabel('Contraseña', { exact: true }).fill(adminDemoAccount.password)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page.getByText('Neoland', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByRole('row')).toHaveCount(5)
  expect(router.directory.requests).toHaveLength(0)
})

async function leaveAdministration(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.location.hash = '#/organization/dashboard'
  })
  await expect(page).toHaveURL(/\/organization\/dashboard$/)
}

test('reentry hides cached directory records until the active administrator is verified', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  const accountMenu = page.locator('summary').filter({ hasText: teacherDisplayName })
  const administration = page.getByRole('button', { name: 'Administración', exact: true })
  await accountMenu.click()
  await administration.click()
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  await leaveAdministration(page)
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  router.beforeIdentityRead = async () => {
    started.resolve()
    await release.promise
  }
  try {
    await accountMenu.click()
    await administration.click()
    await started.promise
    await expect(page.locator('main').getByText('Ana López', { exact: true })).toHaveCount(0)
    await expect(page.getByText('Organización HTTP', { exact: true })).toHaveCount(0)
  } finally {
    release.resolve()
  }
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  expect(router.loginCount).toBe(1)
})

test('reentry after losing the administrator role hides the directory and signs out', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  const accountMenu = page.locator('summary').filter({ hasText: teacherDisplayName })
  const administration = page.getByRole('button', { name: 'Administración', exact: true })
  await accountMenu.click()
  await administration.click()
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  await leaveAdministration(page)
  router.directory.people[0].roles = ['teacher']
  await accountMenu.click()
  await administration.click()
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await expect(page.locator('main').getByText('Ana López', { exact: true })).toHaveCount(0)
  await accountMenu.click()
  await expect(administration).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Cerrar sesión', exact: true })).toBeVisible()
  expect(router.loginCount).toBe(1)
  expect(router.signedIn).toBe(true)
})

test('a first opening after losing the role removes the administration action without showing records', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  router.directory.people[0].roles = ['teacher']
  const accountMenu = page.locator('summary').filter({ hasText: teacherDisplayName })
  await accountMenu.click()
  const readsBeforeOpening = router.directory.requests.length
  await page.getByRole('button', { name: 'Administración', exact: true }).click()
  const directoryReadsAfterOpening = router.directory.requests
    .slice(readsBeforeOpening)
    .filter(({ method, path }) => method === 'GET' && path.startsWith('/organizations/'))
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await expect(page.locator('main').getByText('Ana López', { exact: true })).toHaveCount(0)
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

test('signing out of administration and signing in again reloads the directory', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  const accountMenu = page.locator('summary').filter({ hasText: teacherDisplayName })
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

async function openAdministrationFromToday(page: Page, account: string): Promise<void> {
  await page.locator('summary').filter({ hasText: account }).click()
  await page.getByRole('button', { name: 'Administración', exact: true }).click()
}

test('signing out from Administración and signing back in reads Today again from the API', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  router.todayEmpty = true
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await expect(page.getByText(noClassesToday, { exact: true })).toBeVisible()
  const readsBeforeSignOut = router.todayReads

  await openAdministrationFromToday(page, teacherDisplayName)
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
  const readsBefore = router.directory.requests.length
  await login(page, teacherDemoAccount.email)
  await expect.poll(() => router.todayReads).toBeGreaterThan(readsBeforeSignOut)
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  expect(router.directory.requests.length).toBeGreaterThan(readsBefore)
  expect(router.loginCount).toBe(2)
})

test('an expired administrator session clears the directory and reloads it after login', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await expect(page.getByText(noClassesToday, { exact: true })).toBeVisible()
  const readsBeforeExpiry = router.todayReads

  await openAdministrationFromToday(page, teacherDisplayName)
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await page.getByRole('button', { name: 'Editar Ana López', exact: true }).click()
  await page.getByLabel('Apellidos', { exact: true }).fill('Caducada')
  router.signedIn = false
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
  await expect(page.getByText('Ana López', { exact: true })).toHaveCount(0)
  await login(page, teacherDemoAccount.email)
  await expect.poll(() => router.todayReads).toBeGreaterThan(readsBeforeExpiry)
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  expect(router.loginCount).toBe(2)
})

test('a failed identity check on reentry hides records and retry restores them', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await openAdministrationFromToday(page, teacherDisplayName)
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  await leaveAdministration(page)
  router.failIdentityRead = true
  await openAdministrationFromToday(page, teacherDisplayName)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.locator('main').getByText('Ana López', { exact: true })).toHaveCount(0)
  expect(router.signedIn).toBe(true)

  await page.getByRole('link', { name: 'Volver a Hoy' }).click()
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await expect(page.getByText(noClassesToday, { exact: true })).toBeVisible()

  await openAdministrationFromToday(page, teacherDisplayName)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.locator('main').getByText('Ana López', { exact: true })).toHaveCount(0)

  router.failIdentityRead = false
  await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
  await expect(page.getByText('Organización HTTP', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Personas', exact: true }).first().click()
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  expect(router.loginCount).toBe(1)
})

test('waits for the verified teacher before reading the sessions on direct entry', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  router.todayEmpty = true
  router.signedIn = true
  const identityStarted = Promise.withResolvers<void>()
  const releaseIdentity = Promise.withResolvers<void>()
  router.beforeIdentityRead = async () => {
    identityStarted.resolve()
    await releaseIdentity.promise
  }
  await router.install(page)
  try {
    await page.goto(`${url}?apiTransport=http#/teacher/panel`)
    await identityStarted.promise
    expect(router.todayReads).toBe(0)
    await expect(page.getByText(noClassesToday, { exact: true })).toHaveCount(0)
    releaseIdentity.resolve()

    await expect(page).toHaveURL(/\/teacher\/panel$/)
    await page.locator('summary').filter({ hasText: teacherDisplayName }).click()
    await expect(page.getByRole('button', { name: 'Administración', exact: true })).toBeVisible()
    await expect(page.getByText(noClassesToday, { exact: true })).toBeVisible()
    expect(router.todayReads).toBe(1)
    expect(router.loginCount).toBe(0)
  } finally {
    releaseIdentity.resolve()
  }
})

test('restores the active administrator before reading directory data', async ({ page }) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  router.signedIn = true
  const identityStarted = Promise.withResolvers<void>()
  const releaseIdentity = Promise.withResolvers<void>()
  router.beforeIdentityRead = async () => {
    identityStarted.resolve()
    await releaseIdentity.promise
  }
  await router.install(page)
  try {
    await page.goto(`${url}?apiTransport=http#/admin`)
    await identityStarted.promise
    expect(router.directory.requests).toHaveLength(0)
  } finally {
    releaseIdentity.resolve()
  }
  await expect(page.getByText('Organización HTTP', { exact: true })).toBeVisible()
  expect(router.loginCount).toBe(0)
})
