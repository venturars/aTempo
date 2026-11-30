import type { BrowserContext, Page } from '@playwright/test'
import type { AdminApi, ApiOrganization, ApiPerson, ApiResult } from '../../web/src/admin/adminApi'
import type { ClassSession, Course } from '../../web/src/admin/adminStore'

// Una api-router en memoria para las pruebas de la administración web. Arranca con la
// organización de demo y conserva lo que se guarda mientras dura cada prueba.

const organizationId = 'org-neoland'

function seedPeople(): ApiPerson[] {
  const person = (
    id: string,
    first_name: string,
    last_name: string,
    identification_document: string,
    email: string,
    birth_date: string,
    phone: string | null,
    roles: ApiPerson['roles']
  ): ApiPerson => ({
    id,
    organization_id: organizationId,
    first_name,
    last_name,
    identification_document,
    email,
    birth_date,
    phone,
    roles,
    invitation_status: 'active'
  })
  return [
    person(
      'person-admin',
      'Ventura',
      'Rodríguez',
      '50123456K',
      'profesor@atempo.test',
      '1990-04-12',
      '+34 600 111 222',
      ['organization_admin', 'teacher']
    ),
    person(
      'person-teacher',
      'Lucía',
      'García',
      '23456789D',
      'lucia@neoland.example',
      '1988-09-30',
      '+34 600 333 444',
      ['teacher']
    ),
    person(
      'person-student-ana',
      'Ana',
      'López',
      '34567890V',
      'ana@neoland.example',
      '2001-02-15',
      null,
      ['student']
    ),
    person(
      'person-student-luis',
      'Luis',
      'Martín',
      '45678901G',
      'luis@neoland.example',
      '1999-11-03',
      null,
      ['student']
    )
  ]
}

// Cursos y sesiones siguen en el store local; las pruebas los siembran con estos datos.
export function localSeed(): { courses: Course[]; sessions: ClassSession[] } {
  return {
    courses: [
      {
        id: 'course-web',
        organizationId,
        name: 'AI Engineering',
        teacherId: 'person-admin',
        studentIds: ['person-student-ana', 'person-student-luis']
      },
      {
        id: 'course-design',
        organizationId,
        name: 'Diseño UX/UI',
        teacherId: 'person-teacher',
        studentIds: ['person-student-ana']
      }
    ],
    sessions: [
      {
        id: 'session-web',
        organizationId,
        courseId: 'course-web',
        date: '2026-11-19',
        startsAt: '09:00',
        endsAt: '11:00',
        room: 'Aula 1',
        state: 'scheduled'
      },
      {
        id: 'session-design',
        organizationId,
        courseId: 'course-design',
        date: '2026-11-20',
        startsAt: '10:00',
        endsAt: '12:00',
        room: 'Aula 2',
        state: 'scheduled'
      }
    ]
  }
}

export type FakeRequest = { method: string; path: string; body?: unknown }

export class FakeAdminServer {
  organization: ApiOrganization = { id: organizationId, name: 'Neoland', tax_id: 'B87654321' }
  people: ApiPerson[] = seedPeople()
  requests: FakeRequest[] = []
  // Si no es null, la próxima petición de personas u organización responde con este error.
  nextFailure: { status: number; message: string } | null = null
  private lastId = this.people.length

  sessionPerson(email: string): ApiPerson | null {
    return this.people.find((person) => person.email === email) ?? null
  }

  handle(method: string, path: string, body?: unknown): { status: number; json?: unknown } {
    this.requests.push({ method, path, body })
    if (this.nextFailure !== null) {
      const failure = this.nextFailure
      this.nextFailure = null
      return {
        status: failure.status,
        json: { statusCode: failure.status, message: failure.message }
      }
    }
    if (method === 'POST' && path === '/organizations')
      return this.createOrganization(body as Record<string, unknown>)
    const organizationPath = path.match(/^\/organizations\/([^/]+)(\/people)?$/)
    if (organizationPath) {
      if (organizationPath[1] !== this.organization.id)
        return notFound('La organización no existe.')
      if (!organizationPath[2]) return { status: 200, json: this.organization }
      if (method === 'GET') return { status: 200, json: this.people }
      return this.invite(body as Record<string, unknown>)
    }
    const personPath = path.match(/^\/people\/([^/]+)$/)
    const index = this.people.findIndex((person) => person.id === personPath?.[1])
    if (!personPath || index === -1) return notFound('La persona no existe.')
    if (method === 'DELETE') {
      this.people.splice(index, 1)
      return { status: 204 }
    }
    const fields = body as Partial<ApiPerson>
    // Misma regla que patchPerson de la SDK: solo el admin puede añadir el rol de profesor.
    const current = this.people[index]
    if (
      fields.roles?.includes('teacher') &&
      !current.roles.includes('teacher') &&
      !current.roles.includes('organization_admin')
    )
      return {
        status: 400,
        json: { statusCode: 400, message: 'Solo el administrador puede ser también profesor.' }
      }
    this.people[index] = { ...current, ...fields }
    return { status: 200, json: this.people[index] }
  }

  // Como createOrganization de la SDK: la organización nueva sustituye a la de demo y quien
  // la registra es su único admin. Los 409 llevan los mismos mensajes que la SDK.
  private createOrganization(body: Record<string, unknown>): { status: number; json: unknown } {
    const conflict = (message: string): { status: number; json: unknown } => ({
      status: 409,
      json: { statusCode: 409, message }
    })
    if (body.tax_id === this.organization.tax_id) return conflict('El tax_id ya existe.')
    if (this.people.some((person) => person.email === body.email))
      return conflict('El correo ya existe.')
    if (
      this.people.some((person) => person.identification_document === body.identification_document)
    )
      return conflict('El documento ya existe.')
    const organization: ApiOrganization = {
      id: 'org-new',
      name: String(body.name),
      tax_id: String(body.tax_id)
    }
    const person: ApiPerson = {
      id: 'person-new-admin',
      organization_id: organization.id,
      first_name: String(body.first_name),
      last_name: String(body.last_name),
      identification_document: String(body.identification_document),
      email: String(body.email),
      birth_date: null,
      phone: null,
      roles: ['organization_admin'],
      invitation_status: 'active'
    }
    this.organization = organization
    this.people = [person]
    return { status: 201, json: { organization, person } }
  }

  private invite(body: Record<string, unknown>): { status: number; json: unknown } {
    const email = String(body.email)
    if (this.people.some((person) => person.email === email))
      return {
        status: 409,
        json: { statusCode: 409, message: 'Ya existe una persona con ese correo.' }
      }
    this.lastId += 1
    const person: ApiPerson = {
      id: `person-${this.lastId}`,
      organization_id: this.organization.id,
      first_name: String(body.first_name),
      last_name: String(body.last_name),
      identification_document: String(body.identification_document),
      email,
      birth_date: typeof body.birth_date === 'string' ? body.birth_date : null,
      phone: typeof body.phone === 'string' ? body.phone : null,
      roles: [body.role as 'teacher' | 'student'],
      invitation_status: 'pending'
    }
    this.people.push(person)
    return { status: 201, json: person }
  }
}

function notFound(message: string): { status: number; json: unknown } {
  return { status: 404, json: { statusCode: 404, message } }
}

// Para las pruebas del store en Node: las mismas respuestas, sin HTTP.
export function fakeAdminApi(
  server: FakeAdminServer,
  sessionEmail = 'profesor@atempo.test'
): AdminApi {
  function call<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
    const response = server.handle(method, path, body)
    if (response.status === 401)
      return Promise.resolve({ ok: false, error: 'La sesión ha caducado.', unauthenticated: true })
    if (response.status >= 400) {
      const message = (response.json as { message: string }).message
      return Promise.resolve({ ok: false, error: message, unauthenticated: false })
    }
    return Promise.resolve({ ok: true, value: (response.json ?? null) as T })
  }
  return {
    readSessionPerson: () =>
      Promise.resolve({ ok: true, value: server.sessionPerson(sessionEmail) }),
    getOrganization: (id) => call('GET', `/organizations/${id}`),
    listPeople: (id) => call('GET', `/organizations/${id}/people`),
    invitePerson: (id, fields) => call('POST', `/organizations/${id}/people`, fields),
    patchPerson: (id, fields) => call('PATCH', `/people/${id}`, fields),
    deletePerson: (id) => call('DELETE', `/people/${id}`)
  }
}

// Para las pruebas en el navegador: responde a /api/organizations y /api/people.
export async function routeAdminApi(
  context: BrowserContext,
  server: FakeAdminServer
): Promise<void> {
  await context.route(/\/api\/(organizations|people)(\/|$)/, async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace(/^\/api/, '')
    const response = server.handle(request.method(), path, request.postDataJSON() ?? undefined)
    await route.fulfill({ status: response.status, json: response.json })
  })
}

// El store es el mismo módulo que carga la app en Vite, así que se siembra desde la página.
export async function seedLocalAdminData(page: Page): Promise<void> {
  const seed = localSeed()
  await page.evaluate(async (data) => {
    const store = await import('/src/admin/adminStore.ts')
    store.useAdminStore.setState(data)
  }, seed)
}
