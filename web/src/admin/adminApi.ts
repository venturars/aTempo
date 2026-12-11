import { readWebSession } from '../auth/webSession'
import type { ApiPerson, ApiRole } from '../shared/apiPerson'
import type { AdminError } from './adminText'

export type { ApiPerson, ApiRole }

export type ApiOrganization = {
  id: string
  name: string
  tax_id: string
}

export type ApiPersonFields = {
  first_name: string
  last_name: string
  identification_document: string
  email: string
  birth_date: string | null
  phone: string | null
}

export type ApiResult<T> =
  { ok: true; value: T } | { ok: false; error: AdminError; unauthenticated: boolean }

export type AdminSessionPerson = Pick<
  ApiPerson,
  'id' | 'organization_id' | 'roles' | 'invitation_status'
>

export type AdminRequest = <T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  body?: unknown
) => Promise<ApiResult<T>>

export type ApiCourseFields = {
  name: string
  acronym: string
  start_at: string
  end_at: string
  contract_address: string
}

export type ApiCourse = ApiCourseFields & { id: string; organization_id: string }
export type ApiCourseWrite = ApiCourseFields & { person_ids: string[] }
export type ApiSessionFields = { start_time: string; end_time: string; room: string }
export type ApiScheduledSession = ApiSessionFields & {
  id: string
  organization_id: string
  course_id: string
  date: string
}
export type ApiSessionBatch = {
  sessions: ApiScheduledSession[]
  candidate_count: number
  skipped_count: number
}

export function createSchedulingApi(request: AdminRequest) {
  const courses = (organizationId: string): string => `${organizationPath(organizationId)}/courses`
  const course = (organizationId: string, courseId: string): string =>
    `${courses(organizationId)}/${encodeURIComponent(courseId)}`
  const sessions = (organizationId: string, courseId: string): string =>
    `${course(organizationId, courseId)}/scheduled-sessions`
  return {
    listCourses: (organizationId: string) => request<ApiCourse[]>(courses(organizationId), 'GET'),
    listEnrollment: (organizationId: string, courseId: string) =>
      request<ApiPerson[]>(`${course(organizationId, courseId)}/people`, 'GET'),
    createCourse: (organizationId: string, fields: ApiCourseWrite) =>
      request<ApiCourse>(courses(organizationId), 'POST', fields),
    patchCourse: (organizationId: string, courseId: string, fields: ApiCourseWrite) =>
      request<ApiCourse>(course(organizationId, courseId), 'PATCH', fields),
    deleteCourse: (organizationId: string, courseId: string) =>
      request<null>(course(organizationId, courseId), 'DELETE'),
    listSessions: (organizationId: string, courseId: string) =>
      request<ApiScheduledSession[]>(sessions(organizationId, courseId), 'GET'),
    createSession: (
      organizationId: string,
      courseId: string,
      fields: ApiSessionFields & { date: string }
    ) => request<ApiScheduledSession>(sessions(organizationId, courseId), 'POST', fields),
    createSessionBatch: (
      organizationId: string,
      courseId: string,
      fields: ApiSessionFields & { dates: string[] }
    ) => request<ApiSessionBatch>(`${sessions(organizationId, courseId)}/batch`, 'POST', fields),
    patchSession: (
      organizationId: string,
      courseId: string,
      sessionId: string,
      fields: ApiSessionFields & { date: string }
    ) =>
      request<ApiScheduledSession>(
        `${sessions(organizationId, courseId)}/${encodeURIComponent(sessionId)}`,
        'PATCH',
        fields
      ),
    deleteSession: (organizationId: string, courseId: string, sessionId: string) =>
      request<null>(
        `${sessions(organizationId, courseId)}/${encodeURIComponent(sessionId)}`,
        'DELETE'
      )
  }
}

export type SchedulingApi = ReturnType<typeof createSchedulingApi>

export type AdminApi = {
  readSessionPerson: () => Promise<ApiResult<AdminSessionPerson | null>>
  scheduling?: SchedulingApi
  getOrganization: (organizationId: string) => Promise<ApiResult<ApiOrganization>>
  listPeople: (organizationId: string) => Promise<ApiResult<ApiPerson[]>>
  invitePerson: (
    organizationId: string,
    fields: ApiPersonFields & { role: 'teacher' | 'student' }
  ) => Promise<ApiResult<ApiPerson>>
  patchPerson: (
    personId: string,
    fields: ApiPersonFields & { roles: ApiRole[] }
  ) => Promise<ApiResult<ApiPerson>>
  deletePerson: (personId: string) => Promise<ApiResult<null>>
}

export const connectionFailure = {
  ok: false,
  error: 'errors.connection',
  unauthenticated: false
} as const

export const expiredSession = {
  ok: false,
  error: 'errors.sessionExpired',
  unauthenticated: true
} as const

export function adminResponse<T>(status: number, body: unknown): ApiResult<T> {
  if (status === 401) return expiredSession
  if (status === 403) return { ok: false, error: 'errors.signInAsAdmin', unauthenticated: false }
  if (status === 204) return { ok: true, value: null as T }
  if (status >= 200 && status < 300 && body !== null && body !== undefined) {
    return { ok: true, value: body as T }
  }
  if (
    [400, 404, 409].includes(status) &&
    typeof body === 'object' &&
    body !== null &&
    'message' in body
  ) {
    const message = body.message
    if (typeof message === 'string' && message !== '')
      return { ok: false, error: { server: message }, unauthenticated: false }
  }
  return connectionFailure
}

const request: AdminRequest = async (path, method, body) => {
  try {
    const response = await fetch(`/api${path}`, {
      method,
      credentials: 'include',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const content: unknown =
      response.status === 204 ? null : await response.json().catch(() => null)
    return adminResponse(response.status, content)
  } catch {
    return connectionFailure
  }
}

function organizationPath(organizationId: string): string {
  return `/organizations/${encodeURIComponent(organizationId)}`
}

export function createDirectoryApi(
  request: AdminRequest
): Omit<AdminApi, 'readSessionPerson' | 'scheduling'> {
  return {
    getOrganization: (organizationId) => request(organizationPath(organizationId), 'GET'),
    listPeople: (organizationId) => request(`${organizationPath(organizationId)}/people`, 'GET'),
    invitePerson: (organizationId, fields) =>
      request(`${organizationPath(organizationId)}/people`, 'POST', withoutEmptyOptionals(fields)),
    patchPerson: (personId, fields) =>
      request(`/people/${encodeURIComponent(personId)}`, 'PATCH', fields),
    deletePerson: (personId) => request(`/people/${encodeURIComponent(personId)}`, 'DELETE')
  }
}

export const httpAdminApi: AdminApi = {
  ...createDirectoryApi(request),
  readSessionPerson: async () => {
    try {
      const session = await readWebSession()
      if (session === null) return expiredSession
      return { ok: true, value: session.person }
    } catch {
      return connectionFailure
    }
  }
}

function withoutEmptyOptionals<T extends ApiPersonFields>(fields: T): T {
  const body = { ...fields }
  if (body.birth_date === null) delete (body as Partial<T>).birth_date
  if (body.phone === null) delete (body as Partial<T>).phone
  return body
}

export type NewOrganizationFields = {
  name: string
  tax_id: string
  first_name: string
  last_name: string
  identification_document: string
  email: string
}

// Alta de la organización (#238): crea la organización y a quien la registra como su admin.
export function createOrganization(
  fields: NewOrganizationFields
): Promise<ApiResult<{ organization: ApiOrganization; person: ApiPerson }>> {
  return request('/organizations', 'POST', fields)
}
