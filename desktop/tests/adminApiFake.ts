import type { BrowserContext } from '@playwright/test'
import type {
  AdminApi,
  ApiCourse,
  ApiCourseFields,
  ApiCoursePatch,
  ApiOrganization,
  ApiPerson,
  ApiResult,
  ApiSession,
  ApiSessionBatch,
  ApiSessionFields,
  ApiSessionPatch
} from '../../web/src/admin/adminApi'
import type { ClassSession, Course } from '../../web/src/admin/adminStore'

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

export function localSeed(): { courses: Course[]; sessions: ClassSession[] } {
  return {
    courses: [
      {
        id: 'course-web',
        organizationId,
        name: 'AI Engineering',
        teacherId: 'person-admin',
        studentIds: ['person-student-ana', 'person-student-luis'],
        version: 1
      },
      {
        id: 'course-design',
        organizationId,
        name: 'Diseño UX/UI',
        teacherId: 'person-teacher',
        studentIds: ['person-student-ana'],
        version: 1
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
        version: 1,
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
        version: 1,
        state: 'scheduled'
      }
    ]
  }
}

export type FakeRequest = { method: string; path: string; body?: unknown; idempotencyKey?: string }
type FakeResponse = { status: number; json?: unknown }

function sessionMatches(session: ApiSession, fields: ApiSessionFields): boolean {
  return (
    session.date === fields.date &&
    session.starts_at === fields.starts_at &&
    session.ends_at === fields.ends_at
  )
}

export class FakeAdminServer {
  organization: ApiOrganization = { id: organizationId, name: 'Neoland', tax_id: 'B87654321' }
  people: ApiPerson[] = seedPeople()
  courses: ApiCourse[] = localSeed().courses.map((course) => ({
    id: course.id,
    organization_id: course.organizationId,
    name: course.name,
    teacher_id: course.teacherId,
    student_ids: course.studentIds,
    version: course.version
  }))
  sessions: ApiSession[] = localSeed().sessions.map((session) => ({
    id: session.id,
    organization_id: session.organizationId,
    course_id: session.courseId,
    date: session.date,
    starts_at: session.startsAt,
    ends_at: session.endsAt,
    room: session.room,
    version: session.version
  }))
  requests: FakeRequest[] = []
  nextFailure: { status: number; message: string } | null = null
  invitationDeliveryStatus?: ApiPerson['invitation_delivery_status']
  private lastId = this.people.length
  private lastCourseId = 0
  private lastSessionId = 0
  private courseReceipts = new Map<string, { courseId: string; fields: string }>()

  sessionPerson(email: string): ApiPerson | null {
    return this.people.find((person) => person.email === email) ?? null
  }

  handle(method: string, path: string, body?: unknown, idempotencyKey?: string): FakeResponse {
    this.requests.push({ method, path, body, ...(idempotencyKey ? { idempotencyKey } : {}) })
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
    const coursePath = path.match(
      /^\/organizations\/([^/]+)\/courses(?:\/([^/?]+))?\?view=planning$/
    )
    if (coursePath) {
      if (coursePath[1] !== this.organization.id) return notFound('La organización no existe.')
      return this.handleCourse(method, coursePath[2], body, idempotencyKey)
    }
    const sessionPath = path.match(
      /^\/organizations\/([^/]+)\/courses\/([^/]+)\/sessions(?:\/([^/]+))?$/
    )
    if (sessionPath) {
      if (sessionPath[1] !== this.organization.id) return notFound('La organización no existe.')
      return this.handleSession(method, sessionPath[2], sessionPath[3], body)
    }
    const retryPath = path.match(/^\/organizations\/([^/]+)\/people\/([^/]+)\/invitation\/retry$/)
    if (method === 'POST' && retryPath) {
      const person = this.people.find(
        ({ id, organization_id }) => id === retryPath[2] && organization_id === retryPath[1]
      )
      if (!person) return notFound('La persona no existe.')
      person.invitation_delivery_status = 'sent'
      return { status: 200, json: person }
    }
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
      for (const course of this.courses) {
        if (!course.student_ids.includes(personPath[1])) continue
        course.student_ids = course.student_ids.filter((id) => id !== personPath[1])
        course.version += 1
      }
      this.people.splice(index, 1)
      return { status: 204 }
    }
    const fields = body as Partial<ApiPerson>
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

  private handleCourse(
    method: string,
    id: string | undefined,
    body: unknown,
    idempotencyKey?: string
  ): FakeResponse {
    if (method === 'GET' && id === undefined) return { status: 200, json: this.courses }
    if (method === 'POST' && id === undefined) {
      const fields = body as ApiCourseFields
      const requestFields = JSON.stringify(fields)
      const receipt = idempotencyKey && this.courseReceipts.get(idempotencyKey)
      if (receipt) {
        const course = this.courses.find((item) => item.id === receipt.courseId)
        return course && receipt.fields === requestFields
          ? { status: 201, json: course }
          : { status: 409, json: { statusCode: 409, message: 'El alta ya fue utilizada.' } }
      }
      const course = {
        ...fields,
        id: `course-${++this.lastCourseId}`,
        organization_id: this.organization.id,
        version: 1
      }
      this.courses.push(course)
      if (idempotencyKey)
        this.courseReceipts.set(idempotencyKey, { courseId: course.id, fields: requestFields })
      return { status: 201, json: course }
    }
    const index = this.courses.findIndex((course) => course.id === id)
    if (index === -1) return notFound('El curso no existe.')
    if (method === 'GET') return { status: 200, json: this.courses[index] }
    if (method === 'PATCH') {
      const fields = body as ApiCoursePatch
      const current = this.courses[index]
      if (fields.version === undefined || !Number.isInteger(fields.version) || fields.version < 1)
        return { status: 400, json: { statusCode: 400, message: 'La versión es obligatoria.' } }
      if (fields.version !== current.version)
        return { status: 409, json: { statusCode: 409, message: 'El curso cambió.' } }
      const course = { ...current, ...fields, version: current.version + 1 }
      if (fields.teacher_id !== undefined && fields.teacher_ids === undefined)
        delete course.teacher_ids
      this.courses[index] = course
      return { status: 200, json: course }
    }
    if (method === 'DELETE') {
      this.courses.splice(index, 1)
      this.sessions = this.sessions.filter((session) => session.course_id !== id)
      return { status: 204 }
    }
    return notFound('Ruta de cursos no disponible.')
  }

  private handleSession(
    method: string,
    courseId: string,
    id: string | undefined,
    body: unknown
  ): FakeResponse {
    if (!this.courses.some((course) => course.id === courseId))
      return notFound('El curso no existe.')
    const sessions = this.sessions.filter((session) => session.course_id === courseId)
    if (method === 'GET' && id === undefined) return { status: 200, json: sessions }
    if (method === 'POST' && id === 'batch') {
      const { dates, ...schedule } = body as Omit<ApiSessionFields, 'date'> & { dates: string[] }
      const batch: ApiSessionBatch = {
        sessions: [],
        candidate_count: dates.length,
        skipped_count: 0
      }
      for (const date of dates) {
        const fields = { ...schedule, date }
        if ([...sessions, ...batch.sessions].some((session) => sessionMatches(session, fields))) {
          batch.skipped_count += 1
        } else {
          batch.sessions.push(this.createSession(courseId, fields))
        }
      }
      return { status: 201, json: batch }
    }
    if (method === 'POST' && id === undefined) {
      const fields = body as ApiSessionFields
      // Como el servidor real: el mismo horario del curso ya ocupado es un conflicto, da igual el aula.
      if (sessions.some((session) => sessionMatches(session, fields)))
        return {
          status: 409,
          json: { statusCode: 409, message: 'El horario ya está ocupado en este curso.' }
        }
      return { status: 201, json: this.createSession(courseId, fields) }
    }
    const index = this.sessions.findIndex(
      (session) => session.id === id && session.course_id === courseId
    )
    if (index === -1) return notFound('La sesión no existe.')
    if (method === 'PATCH') {
      const current = this.sessions[index]
      const fields = body as ApiSessionPatch
      if (!Number.isSafeInteger(fields.version) || fields.version < 1)
        return { status: 400, json: { statusCode: 400, message: 'La versión es obligatoria.' } }
      if (fields.version !== current.version)
        return {
          status: 409,
          json: {
            statusCode: 409,
            code: 'SCHEDULED_SESSION_VERSION_CONFLICT',
            message: 'La sesión cambió. Consulta la ficha actualizada.'
          }
        }
      const session = { ...current, ...fields, version: current.version + 1 }
      this.sessions[index] = session
      return { status: 200, json: session }
    }
    if (method === 'DELETE') {
      this.sessions.splice(index, 1)
      return { status: 204 }
    }
    return notFound('Ruta de sesiones no disponible.')
  }

  private createSession(courseId: string, fields: ApiSessionFields): ApiSession {
    const session = {
      ...fields,
      id: `session-${++this.lastSessionId}`,
      organization_id: this.organization.id,
      course_id: courseId,
      version: 1
    }
    this.sessions.push(session)
    return session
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
    this.courses = []
    this.sessions = []
    this.courseReceipts.clear()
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
      invitation_status: 'pending',
      ...(this.invitationDeliveryStatus === undefined
        ? {}
        : { invitation_delivery_status: this.invitationDeliveryStatus })
    }
    this.people.push(person)
    return { status: 201, json: person }
  }
}

function notFound(message: string): { status: number; json: unknown } {
  return { status: 404, json: { statusCode: 404, message } }
}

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

export async function routeAdminApi(
  context: BrowserContext,
  server: FakeAdminServer
): Promise<void> {
  await context.route(/\/api\/(organizations|people)(\/|$)/, async (route) => {
    const request = route.request()
    const { pathname, search } = new URL(request.url())
    const path = pathname.replace(/^\/api/, '') + search
    const response = server.handle(
      request.method(),
      path,
      request.postDataJSON() ?? undefined,
      request.headers()['idempotency-key']
    )
    await route.fulfill({ status: response.status, json: response.json })
  })
}
