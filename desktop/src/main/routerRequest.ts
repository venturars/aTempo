import type { RouterRequest, RouterResponse } from '../preload/router'

const segment = '[^/?#]+'
const organization = `/organizations/${segment}`
const courses = `${organization}/courses`
const course = `${courses}/${segment}`
const planningQuery = '\\?view=planning'
const planningCourses = RegExp(`^${courses}${planningQuery}$`)
const planningCourse = RegExp(`^${course}${planningQuery}$`)
const sessions = `${course}/sessions`
const person = `/people/${segment}`
const timeZoneQuery = '\\?time_zone=[A-Za-z][A-Za-z\\d_.-]*(?:(?:%2[Ff]|%2[Bb])[A-Za-z\\d_.-]+)*'
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

const adminRoutes: Record<RouterRequest['method'], RegExp[]> = {
  GET: [
    RegExp(`^${organization}$`),
    RegExp(`^${organization}/people$`),
    planningCourses,
    planningCourse,
    RegExp(`^${sessions}$`)
  ],
  POST: [
    RegExp(`^${organization}/people$`),
    RegExp(`^${organization}/people/${segment}/invitation/retry$`),
    planningCourses,
    RegExp(`^${sessions}(?:/batch)?$`)
  ],
  PATCH: [RegExp(`^${person}$`), planningCourse, RegExp(`^${sessions}/${segment}$`)],
  DELETE: [RegExp(`^${person}$`), planningCourse, RegExp(`^${sessions}/${segment}$`)],
  PUT: []
}

const contractRoutes: Record<RouterRequest['method'], RegExp[]> = {
  GET: [
    /^\/sessions\?date=\d{4}-\d{2}-\d{2}$/,
    RegExp(`^/sessions/${segment}$`),
    RegExp(`^/sessions/${segment}/attendances$`),
    RegExp(`^/sessions/${segment}/check-in-code$`),
    RegExp(`^/courses/${segment}/students$`),
    /^\/students\/me\/attendances$/,
    RegExp(`^/courses/${segment}/notices$`),
    RegExp(`^/students/me/next-scheduled-session${timeZoneQuery}$`),
    RegExp(`^/organization/dashboard${timeZoneQuery}$`)
  ],
  POST: [
    RegExp(`^/sessions/${segment}/open$`),
    RegExp(`^/sessions/${segment}/close$`),
    /^\/trends$/,
    /^\/students\/me\/notices$/
  ],
  PUT: [RegExp(`^/sessions/${segment}/attendances/${segment}$`)],
  PATCH: [],
  DELETE: []
}

function decodedSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

function keepsItsPath(path: string): boolean {
  const url = URL.parse(path, 'http://router.invalid')
  if (url === null || `${url.pathname}${url.search}` !== path) return false
  return url.pathname.split('/').every((segment) => {
    const decoded = decodedSegment(segment)
    return decoded !== null && decoded !== '.' && decoded !== '..' && !/[/\\]/.test(decoded)
  })
}

export function isContractRequest(request: unknown): request is RouterRequest {
  if (typeof request !== 'object' || request === null) return false
  const { method, path, idempotencyKey } = request as Partial<RouterRequest>
  if (
    method !== 'GET' &&
    method !== 'POST' &&
    method !== 'PUT' &&
    method !== 'PATCH' &&
    method !== 'DELETE'
  )
    return false
  if (typeof path !== 'string' || !keepsItsPath(path)) return false
  if (
    idempotencyKey !== undefined &&
    (method !== 'POST' ||
      !planningCourses.test(path) ||
      typeof idempotencyKey !== 'string' ||
      !uuid.test(idempotencyKey))
  )
    return false
  return (
    contractRoutes[method].some((route) => route.test(path)) || isAdminRequest({ method, path })
  )
}

export function isAdminRequest(request: RouterRequest): boolean {
  return adminRoutes[request.method].some((route) => route.test(request.path))
}

export function belongsToAdminOrganization(
  request: RouterRequest,
  organizationId: string
): boolean {
  const [, resource, id] = request.path.split('/')
  return (
    resource === 'people' || (resource === 'organizations' && decodedSegment(id) === organizationId)
  )
}

export async function sendRouterRequest(
  baseUrl: string,
  accessToken: string | null,
  request: RouterRequest,
  timeout: number,
  redirect: RequestRedirect = 'follow'
): Promise<RouterResponse> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (request.body !== undefined) headers['Content-Type'] = 'application/json'
  if (accessToken !== null) headers.Authorization = `Bearer ${accessToken}`
  if (request.idempotencyKey !== undefined) headers['Idempotency-Key'] = request.idempotencyKey

  let response: Response
  try {
    response = await fetch(`${baseUrl}${request.path}`, {
      method: request.method,
      redirect,
      headers,
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      signal: AbortSignal.timeout(timeout)
    })
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    return { kind: 'no-response', reason: timedOut ? 'timeout' : 'network' }
  }

  const body: unknown = await response.json().catch(() => null)
  return { kind: 'response', status: response.status, statusText: response.statusText, body }
}

type NoResponse = Extract<RouterResponse, { kind: 'no-response' }>

export type AccessTokenRenewal =
  { kind: 'renewed'; token: string } | { kind: 'rejected' } | NoResponse

const staleRequest: NoResponse = { kind: 'no-response', reason: 'network' }

type RefreshOptions = {
  accessToken: string | null
  budget: number
  refresh: (timeout: number) => Promise<AccessTokenRenewal>
  signOut: (rejectedToken: string | null) => boolean
  isCurrent?: () => boolean
}

export async function sendWithRefresh(
  baseUrl: string,
  request: RouterRequest,
  { accessToken, budget, refresh, signOut, isCurrent = () => true }: RefreshOptions
): Promise<RouterResponse> {
  const deadline = Date.now() + budget
  const remaining = (): number => Math.max(0, deadline - Date.now())
  const response = await sendRouterRequest(baseUrl, accessToken, request, remaining())
  if (!isCurrent()) return staleRequest
  if (response.kind !== 'response' || response.status !== 401) return response
  const renewal = accessToken === null ? { kind: 'rejected' as const } : await refresh(remaining())
  if (!isCurrent()) return staleRequest
  if (renewal.kind === 'no-response') return renewal
  if (renewal.kind === 'rejected') return signOut(accessToken) ? response : staleRequest
  const retried = await sendRouterRequest(baseUrl, renewal.token, request, remaining())
  if (!isCurrent()) return staleRequest
  if (retried.kind === 'response' && retried.status === 401 && !signOut(renewal.token)) {
    return staleRequest
  }
  return retried
}
