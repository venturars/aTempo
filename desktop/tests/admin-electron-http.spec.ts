import { resolve } from 'node:path'
import type { AddressInfo } from 'node:net'
import { expect, test, type Page } from '@playwright/test'
import { createServer, type InlineConfig, type ViteDevServer } from 'vite'
import electronConfig from '../electron.vite.config'
import { adminDemoAccount } from '../src/renderer/src/login/adminDemoAccount'
import { teacherDemoAccount } from '../src/renderer/src/login/teacherDemoAccount'
import type { AuthUser } from '../src/preload/auth'
import type { RouterRequest, RouterResponse } from '../src/preload/router'
import type {
  ApiCourse,
  ApiCourseWrite,
  ApiScheduledSession,
  ApiSessionFields
} from '../../web/src/admin/adminApi'
import { FakeAdminServer } from './adminApiFake'

const adminEmail = 'admin@organizacion.test'
const organizationId = 'org-http'
const coursesPath = `/organizations/${organizationId}/courses`
const courseId = 'course-api'
const coursePath = `${coursesPath}/${courseId}`
const sessionsPath = `${coursePath}/scheduled-sessions`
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
  course: ApiCourse | null = null
  enrollment: string[] = []
  sessions: ApiScheduledSession[] = []
  signedIn = false
  loginCount = 0
  dropBatchResponse = false
  nextCourseFailure = false

  constructor(private readonly email = adminEmail) {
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

  handle({ method, path, body }: RouterRequest): RouterResponse {
    if (!this.signedIn) return response(401)
    if (path === coursesPath && method === 'GET')
      return response(200, this.course ? [this.course] : [])
    if (
      (path === coursesPath && method === 'POST') ||
      (path === coursePath && method === 'PATCH')
    ) {
      if (this.nextCourseFailure) {
        this.nextCourseFailure = false
        return response(503)
      }
      const { person_ids, ...fields } = body as ApiCourseWrite
      this.course = { id: courseId, organization_id: organizationId, ...fields }
      this.enrollment = person_ids
      return response(200, this.course)
    }
    if (path === coursePath && method === 'DELETE') {
      this.course = null
      this.enrollment = []
      this.sessions = []
      return response(204)
    }
    if (path === `${coursePath}/people` && method === 'GET') {
      return response(
        200,
        this.enrollment.map((personId) =>
          this.directory.people.find((person) => person.id === personId)
        )
      )
    }
    if (path === sessionsPath && method === 'GET') return response(200, this.sessions)
    if (path === `${sessionsPath}/batch` && method === 'POST') {
      const { dates, ...fields } = body as ApiSessionFields & { dates: string[] }
      const sessions = dates
        .filter((date) => !this.sessions.some((session) => session.date === date))
        .map((date) => ({
          ...fields,
          id: `session-${date}`,
          organization_id: organizationId,
          course_id: courseId,
          date
        }))
      this.sessions.push(...sessions)
      if (this.dropBatchResponse) {
        this.dropBatchResponse = false
        return { kind: 'no-response', reason: 'network' }
      }
      return response(201, {
        sessions,
        candidate_count: dates.length,
        skipped_count: dates.length - sessions.length
      })
    }
    if (path.startsWith(`${sessionsPath}/`)) {
      const sessionId = path.slice(sessionsPath.length + 1)
      if (method === 'DELETE') {
        this.sessions = this.sessions.filter((session) => session.id !== sessionId)
        return response(204)
      }
      if (method === 'PATCH') {
        const existing = this.sessions.find((session) => session.id === sessionId)
        if (!existing) return response(404)
        const updated = { ...existing, ...(body as ApiSessionFields & { date: string }) }
        this.sessions = this.sessions.map((session) =>
          session.id === sessionId ? updated : session
        )
        return response(200, updated)
      }
    }
    const result = this.directory.handle(method, path, body)
    return response(result.status, result.json)
  }

  async install(page: Page, configured = true): Promise<void> {
    const identity = (): AuthUser | null => {
      const person = this.directory.sessionPerson(this.email)
      return this.signedIn && person ? { email: this.email, person } : null
    }
    await page.exposeFunction('desktopReadUser', identity)
    await page.exposeFunction('desktopLogin', ({ email }: { email: string }) => {
      if (email !== this.email) throw new Error('INVALID_CREDENTIALS')
      this.loginCount += 1
      this.signedIn = true
      return identity()
    })
    await page.exposeFunction('desktopLogout', () => {
      this.signedIn = false
    })
    await page.exposeFunction('desktopRequest', (request: RouterRequest) => this.handle(request))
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
  await page.getByLabel('Siglas').fill('HTTP')
  await page.getByLabel('Inicio del curso').fill('2026-12-01T09:00')
  await page.getByLabel('Fin del curso').fill('2026-12-30T10:00')
  await page.getByLabel('Dirección del contrato').fill(`0x${'0'.repeat(39)}1`)
  await page.getByLabel('Profesor', { exact: true }).selectOption('person-admin')
  await page.getByRole('checkbox', { name: 'Ana López' }).check()
  router.nextCourseFailure = true
  await page.getByRole('button', { name: 'Guardar curso' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(router.course).toBeNull()
  await page.getByRole('button', { name: 'Guardar curso' }).click()
  await expect(page).toHaveURL(/\/admin\/courses\/course-api$/)
  expect(router.enrollment).toEqual(['person-admin', 'person-student-ana'])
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
  expect(router.sessions).toHaveLength(2)
  await page.getByRole('button', { name: 'Guardar sesiones' }).click()
  await expect(page.getByRole('cell', { name: 'Aula HTTP' })).toHaveCount(2)
  router.enrollment.unshift('person-teacher')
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
  await page.getByRole('button', { name: 'Editar sesión' }).click()
  await page.getByLabel('Aula', { exact: true }).fill('Aula actualizada')
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(page.getByRole('button', { name: 'Editar sesión' })).toBeVisible()
  expect(router.sessions[0].room).toBe('Aula actualizada')
  await page.getByRole('button', { name: 'Eliminar sesión' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Eliminar', exact: true }).click()
  await expect(page.getByRole('cell', { name: 'Aula HTTP' })).toHaveCount(1)
  await page.reload()
  await expect(page.getByRole('cell', { name: 'Aula HTTP' })).toHaveCount(1)
  await page.getByRole('button', { name: 'Editar curso' }).click()
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(page.getByRole('alert')).toContainText('Selecciona un profesor')
  expect(router.enrollment).toEqual(['person-teacher', 'person-admin', 'person-student-ana'])
  await page.getByLabel('Profesor', { exact: true }).selectOption('person-admin')
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(page.getByRole('button', { name: 'Editar curso' })).toBeVisible()
  expect(router.enrollment).toEqual(['person-admin', 'person-student-ana'])
  await page.getByRole('button', { name: 'Editar curso' }).click()
  router.signedIn = false
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
  await login(page)
  await page.getByRole('link', { name: 'Cursos', exact: true }).first().click()
  await page.getByRole('link', { name: 'Curso conectado' }).click()
  await page.getByRole('button', { name: 'Eliminar curso' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Eliminar', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Curso conectado' })).toHaveCount(0)
  expect(router.course).toBeNull()
  expect(router.sessions).toHaveLength(0)
})

test('keeps Today as the entry point when the demo teacher also administers an organization', async ({
  page
}) => {
  const router = new AdminRouter(teacherDemoAccount.email)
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

test('omits the administration action for a teacher without that role', async ({ page }) => {
  const router = new AdminRouter(teacherDemoAccount.email)
  router.directory.people[0].roles = ['teacher']
  await router.install(page)
  await page.goto(`${url}?apiTransport=http`)
  await login(page, teacherDemoAccount.email)
  await expect(page).toHaveURL(/\/teacher\/panel$/)
  await page.locator('summary').filter({ hasText: teacherDemoAccount.name }).click()
  await expect(page.getByRole('button', { name: 'Administración', exact: true })).toHaveCount(0)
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
