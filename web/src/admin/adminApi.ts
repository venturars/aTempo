import { readWebSession } from '../auth/webSession'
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

export type ApiResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: AdminError; unauthenticated: boolean; status?: number; code?: string }

export type ApiCourseFields = { name: string; teacher_id: string; student_ids: string[] }
type ApiCoursePatch = ApiCourseFields & { version: number }
export type ApiCourse = ApiCoursePatch & { id: string; organization_id: string }
export type ApiSessionFields = { date: string; starts_at: string; ends_at: string; room: string }
export type ApiSessionPatch = ApiSessionFields & { version: number }
export type ApiSession = ApiSessionPatch & {
  id: string
  organization_id: string
  course_id: string
}
type ApiSessionBatchFields = Omit<ApiSessionFields, 'date'> & { dates: string[] }
export type ApiSessionBatch = {
  sessions: ApiSession[]
  candidate_count: number
  skipped_count: number
}

export type AdminPlanningApi = {
  listCourses: (organizationId: string) => Promise<ApiResult<ApiCourse[]>>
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
  readSessionPerson: (signal?: AbortSignal) => Promise<ApiResult<ApiPerson | null>>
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
  planning?: AdminPlanningApi
}

const connectionError: AdminError = 'errors.connection'
const sessionError: AdminError = 'errors.sessionExpired'

async function request<T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  body?: unknown,
  requestHeaders?: HeadersInit
): Promise<ApiResult<T>> {
  const headers = new Headers(requestHeaders)
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  let response: Response
  try {
    response = await fetch(apiUrl(path), {
      method,
      credentials: 'include',
      cache: 'no-store',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    })
  } catch {
    return { ok: false, error: connectionError, unauthenticated: false }
  }
  if (response.status === 401) return { ok: false, error: sessionError, unauthenticated: true }
  if (response.status === 204) return { ok: true, value: null as T }
  if (!response.ok)
    return {
      ok: false,
      ...(await errorDetails(response)),
      unauthenticated: false,
      status: response.status
    }
  try {
    return { ok: true, value: (await response.json()) as T }
  } catch {
    return { ok: false, error: connectionError, unauthenticated: false }
  }
}

async function errorDetails(response: Response): Promise<{ error: AdminError; code?: string }> {
  if (![400, 404, 409].includes(response.status)) return { error: connectionError }
  try {
    const body = (await response.json()) as { code?: unknown; message?: unknown } | null
    if (response.status === 409 && body?.code === 'SCHEDULED_SESSION_VERSION_CONFLICT')
      return { error: 'errors.sessionVersionConflict' }
    if (typeof body?.message === 'string' && body.message !== '') {
      return {
        error: { server: body.message },
        code: typeof body.code === 'string' ? body.code : undefined
      }
    }
  } catch {
    return { error: connectionError }
  }
  return { error: connectionError }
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

export const httpAdminApi: AdminApi & { planning: AdminPlanningApi } = {
  readSessionPerson: async (signal) => {
    try {
      const session = await readWebSession({ signal })
      if (session === null) return { ok: false, error: sessionError, unauthenticated: true }
      return { ok: true, value: session.person }
    } catch {
      return { ok: false, error: connectionError, unauthenticated: false }
    }
  },
  getOrganization: (organizationId) => request(`/organizations/${organizationId}`, 'GET'),
  listPeople: (organizationId) => request(`/organizations/${organizationId}/people`, 'GET'),
  invitePerson: (organizationId, fields) =>
    request(`/organizations/${organizationId}/people`, 'POST', withoutEmptyOptionals(fields)),
  patchPerson: (personId, fields) => request(`/people/${personId}`, 'PATCH', fields),
  deletePerson: (personId) => request(`/people/${personId}`, 'DELETE'),
  planning: {
    listCourses: (organizationId) => request(`${coursesPath(organizationId)}?view=planning`, 'GET'),
    createCourse: (organizationId, fields, idempotencyKey) =>
      request(
        `${coursesPath(organizationId)}?view=planning`,
        'POST',
        fields,
        idempotencyKey === undefined ? undefined : { 'Idempotency-Key': idempotencyKey }
      ),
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
