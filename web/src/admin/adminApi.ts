import { readWebSession } from '../auth/webSession'
import type { ApiPerson, ApiRole } from '../shared/apiPerson'

export type { ApiPerson, ApiRole }

// Personas y organización viven en api-router (#260). La cookie HttpOnly de la sesión web
// viaja sola con credentials: 'include'; el token nunca se lee desde JavaScript.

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

// unauthenticated avisa al store de que la sesión ya no vale y hay que volver al login.
export type ApiResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; unauthenticated: boolean }

export type AdminApi = {
  readSessionPerson: () => Promise<ApiResult<ApiPerson | null>>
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

export const connectionError = 'No se ha podido conectar con aTempo. Prueba otra vez.'
const sessionError = 'La sesión ha caducado. Vuelve a entrar.'

async function request<T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  body?: unknown
): Promise<ApiResult<T>> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'include',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
  } catch {
    return { ok: false, error: connectionError, unauthenticated: false }
  }
  if (response.status === 401) return { ok: false, error: sessionError, unauthenticated: true }
  if (response.status === 204) return { ok: true, value: null as T }
  if (!response.ok) return { ok: false, error: await errorMessage(response), unauthenticated: false }
  // Un cuerpo que no es JSON (por ejemplo, un proxy que sirve HTML) cuenta como fallo de conexión.
  try {
    return { ok: true, value: (await response.json()) as T }
  } catch {
    return { ok: false, error: connectionError, unauthenticated: false }
  }
}

// 400, 404 y 409 traen el motivo en message; el resto es un fallo de conexión con la API.
async function errorMessage(response: Response): Promise<string> {
  if (![400, 404, 409].includes(response.status)) return connectionError
  try {
    const body = (await response.json()) as { message?: unknown }
    return typeof body.message === 'string' && body.message !== '' ? body.message : connectionError
  } catch {
    return connectionError
  }
}

export const httpAdminApi: AdminApi = {
  readSessionPerson: async () => {
    try {
      const session = await readWebSession()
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
  deletePerson: (personId) => request(`/people/${personId}`, 'DELETE')
}

// Al invitar, la fecha y el teléfono vacíos no se mandan: la API los guarda como null.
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
