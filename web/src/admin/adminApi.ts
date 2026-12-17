import { beginAdminSessionRequest, readWebSession } from '../auth/webSession'
import { apiUrl } from '../shared/apiUrl'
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

export type AdminSessionPerson = Pick<
  ApiPerson,
  'id' | 'organization_id' | 'roles' | 'invitation_status'
>

export type ApiResult<T> =
  | { ok: true; value: T }
  | {
      ok: false
      error: AdminError
      unauthenticated: boolean
      status?: number
      code?: string
    }

export type ApiCourseFields = {
  name: string
  teacher_id: string
  teacher_ids?: string[]
  student_ids: string[]
}
export type ApiCoursePatch = Partial<ApiCourseFields> & { version: number }
export type ApiCourse = ApiCourseFields & {
  id: string
  organization_id: string
  version: number
}
export type ApiSessionFields = {
  date: string
  starts_at: string
  ends_at: string
  room: string
}
export type ApiSessionPatch = ApiSessionFields & { version: number }
export type ApiSession = ApiSessionPatch & {
  id: string
  organization_id: string
  course_id: string
}
type ApiSessionBatchFields = Omit<ApiSessionFields, 'date'> & {
  dates: string[]
}
export type ApiSessionBatch = {
  sessions: ApiSession[]
  candidate_count: number
  skipped_count: number
}

export type AdminPlanningApi = {
  listCourses: (organizationId: string) => Promise<ApiResult<ApiCourse[]>>
  getCourse: (organizationId: string, courseId: string) => Promise<ApiResult<ApiCourse>>
  createCourse: (
    organizationId: string,
    fields: ApiCourseFields,
    idempotencyKey?: string
  ) => Promise<ApiResult<ApiCourse>>
  patchCourse: (
    organizationId: string,
    courseId: string,
    fields: ApiCoursePatch
  ) => Promise<ApiResult<ApiCourse>>
  deleteCourse: (organizationId: string, courseId: string) => Promise<ApiResult<null>>
  listSessions: (organizationId: string, courseId: string) => Promise<ApiResult<ApiSession[]>>
  createSession: (
    organizationId: string,
    courseId: string,
    fields: ApiSessionFields
  ) => Promise<ApiResult<ApiSession>>
  createSessionBatch: (
    organizationId: string,
    courseId: string,
    fields: ApiSessionBatchFields
  ) => Promise<ApiResult<ApiSessionBatch>>
  patchSession: (
    organizationId: string,
    courseId: string,
    sessionId: string,
    fields: ApiSessionPatch
  ) => Promise<ApiResult<ApiSession>>
  deleteSession: (
    organizationId: string,
    courseId: string,
    sessionId: string
  ) => Promise<ApiResult<null>>
}

export type AdminApi = {
  // La sesión ya tenía acceso de administración: si la identidad no lo confirma, lo ha perdido.
  accessGrantedAtSignIn?: boolean
  readSessionPerson: (signal?: AbortSignal) => Promise<ApiResult<AdminSessionPerson | null>>
  getOrganization: (organizationId: string) => Promise<ApiResult<ApiOrganization>>
  listPeople: (organizationId: string) => Promise<ApiResult<ApiPerson[]>>
  invitePerson: (
    organizationId: string,
    fields: ApiPersonFields & { role: 'teacher' | 'student' }
  ) => Promise<ApiResult<ApiPerson>>
  retryPersonInvitation?: (
    organizationId: string,
    personId: string
  ) => Promise<ApiResult<ApiPerson>>
  patchPerson: (
    personId: string,
    fields: ApiPersonFields & { roles: ApiRole[] }
  ) => Promise<ApiResult<ApiPerson>>
  deletePerson: (personId: string) => Promise<ApiResult<null>>
  planning?: AdminPlanningApi
}

export type AdminRequest = <T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  body?: unknown,
  idempotencyKey?: string
) => Promise<ApiResult<T>>

export const connectionFailure = {
  ok: false,
  error: 'errors.connection',
  unauthenticated: false
} as const

export const expiredSession = {
  ok: false,
  error: 'errors.sessionExpired',
  unauthenticated: true,
  status: 401
} as const

export function adminResponse<T>(status: number, body: unknown): ApiResult<T> {
  if (status === 401) return expiredSession
  if (status === 204) return { ok: true, value: null as T }
  if (status >= 200 && status < 300)
    return body === null ? connectionFailure : { ok: true, value: body as T }

  if ([400, 404, 409].includes(status) && typeof body === 'object' && body !== null) {
    const code = 'code' in body && typeof body.code === 'string' ? body.code : undefined
    if (status === 409 && code === 'SCHEDULED_SESSION_VERSION_CONFLICT') {
      return {
        ...connectionFailure,
        error: 'errors.sessionVersionConflict',
        status,
        code
      }
    }
    if ('message' in body && typeof body.message === 'string' && body.message !== '') {
      return {
        ...connectionFailure,
        error: { server: body.message },
        status,
        code
      }
    }
  }
  return { ...connectionFailure, status }
}

const send: AdminRequest = async (path, method, body, idempotencyKey) => {
  const headers = new Headers()
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  if (idempotencyKey !== undefined) headers.set('Idempotency-Key', idempotencyKey)
  try {
    const response = await fetch(apiUrl(path), {
      method,
      credentials: 'include',
      cache: 'no-store',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    return adminResponse(response.status, await response.json().catch(() => null))
  } catch {
    return connectionFailure
  }
}

const request: AdminRequest = async <T>(
  ...args: Parameters<AdminRequest>
): Promise<ApiResult<T>> => {
  const session = beginAdminSessionRequest()
  if (!session.isCurrent()) return connectionFailure
  const response = await send<T>(...args)
  if (!session.isCurrent()) return connectionFailure
  if (response.ok || response.status !== 401) return response
  try {
    const renewed = await session.renew()
    if (!session.isCurrent()) return connectionFailure
    if (renewed === 'rejected') return expiredSession
    const retried = await send<T>(...args)
    return session.isCurrent() ? retried : connectionFailure
  } catch {
    return connectionFailure
  }
}

function coursesPath(organizationId: string): string {
  return `/organizations/${encodeURIComponent(organizationId)}/courses`
}

function coursePath(organizationId: string, courseId: string): string {
  return `${coursesPath(organizationId)}/${encodeURIComponent(courseId)}`
}

function sessionsPath(organizationId: string, courseId: string): string {
  return `${coursePath(organizationId, courseId)}/sessions`
}

export function createDirectoryApi(
  request: AdminRequest
): Omit<AdminApi, 'readSessionPerson' | 'planning'> {
  return {
    getOrganization: (organizationId) => request(`/organizations/${organizationId}`, 'GET'),
    listPeople: (organizationId) => request(`/organizations/${organizationId}/people`, 'GET'),
    invitePerson: (organizationId, fields) =>
      request(`/organizations/${organizationId}/people`, 'POST', withoutEmptyOptionals(fields)),
    retryPersonInvitation: (organizationId, personId) =>
      request(
        `/organizations/${encodeURIComponent(organizationId)}/people/${encodeURIComponent(personId)}/invitation/retry`,
        'POST'
      ),
    patchPerson: (personId, fields) => request(`/people/${personId}`, 'PATCH', fields),
    deletePerson: (personId) => request(`/people/${personId}`, 'DELETE')
  }
}

export function createPlanningApi(request: AdminRequest): AdminPlanningApi {
  return {
    listCourses: (organizationId) => request(`${coursesPath(organizationId)}?view=planning`, 'GET'),
    getCourse: (organizationId, courseId) =>
      request(`${coursePath(organizationId, courseId)}?view=planning`, 'GET'),
    createCourse: (organizationId, fields, idempotencyKey) =>
      request(`${coursesPath(organizationId)}?view=planning`, 'POST', fields, idempotencyKey),
    patchCourse: (organizationId, courseId, fields) =>
      request(`${coursePath(organizationId, courseId)}?view=planning`, 'PATCH', fields),
    deleteCourse: (organizationId, courseId) =>
      request(`${coursePath(organizationId, courseId)}?view=planning`, 'DELETE'),
    listSessions: (organizationId, courseId) =>
      request(sessionsPath(organizationId, courseId), 'GET'),
    createSession: (organizationId, courseId, fields) =>
      request(sessionsPath(organizationId, courseId), 'POST', fields),
    createSessionBatch: (organizationId, courseId, fields) =>
      request(`${sessionsPath(organizationId, courseId)}/batch`, 'POST', fields),
    patchSession: (organizationId, courseId, sessionId, fields) =>
      request(
        `${sessionsPath(organizationId, courseId)}/${encodeURIComponent(sessionId)}`,
        'PATCH',
        fields
      ),
    deleteSession: (organizationId, courseId, sessionId) =>
      request(
        `${sessionsPath(organizationId, courseId)}/${encodeURIComponent(sessionId)}`,
        'DELETE'
      )
  }
}

export const httpAdminApi: AdminApi & { planning: AdminPlanningApi } = {
  ...createDirectoryApi(request),
  planning: createPlanningApi(request),
  readSessionPerson: async (signal) => {
    try {
      const session = await readWebSession({ signal })
      return session === null ? expiredSession : { ok: true, value: session.person }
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
  return send('/organizations', 'POST', fields)
}
