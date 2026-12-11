import type { ApiPerson } from '../shared/apiPerson'

export type WebProfile = 'admin' | 'student'

export type WebSession = {
  email: string
  profile: WebProfile
  person: ApiPerson | null
}

const loginErrorCode = 'WEB_LOGIN_FAILED'
export const registerErrorCodes = {
  existingAccount: 'WEB_REGISTER_EXISTING_ACCOUNT',
  weakPassword: 'WEB_REGISTER_WEAK_PASSWORD',
  failed: 'WEB_REGISTER_FAILED'
} as const

const sessionCookieLock = 'atempo-web-session-cookie'
let sessionCookieQueue: Promise<void> = Promise.resolve()

async function withSessionCookieLock<T>(
  action: () => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return await navigator.locks.request(sessionCookieLock, { mode: 'exclusive', signal }, action)
  }

  if (signal?.aborted) throw signal.reason
  const result = sessionCookieQueue.then(() => {
    if (signal?.aborted) throw signal.reason
    return action()
  })
  sessionCookieQueue = result.then(() => undefined, () => undefined)
  return result
}

function jsonRequest(
  path: string,
  method: 'POST' | 'GET',
  body?: unknown,
  signal?: AbortSignal
): Promise<Response> {
  return fetch(path, {
    method,
    credentials: 'include',
    cache: 'no-store',
    signal,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
}

async function consumeResponse(response: Response): Promise<void> {
  await response.arrayBuffer().catch(() => undefined)
}

export function loginWebSession(email: string, password: string): Promise<WebSession> {
  return withSessionCookieLock(async () => {
    const response = await jsonRequest('/api/auth/login', 'POST', {
      email: email.trim().toLowerCase(),
      password
    })
    if (response.ok) return (await response.json()) as WebSession
    await consumeResponse(response)
    throw new Error(loginErrorCode)
  })
}

// Crear cuenta: Auth0 crea el acceso y el router deja la sesión web abierta, como en el login.
export function registerWebSession(email: string, password: string): Promise<WebSession> {
  return withSessionCookieLock(async () => {
    const response = await jsonRequest('/api/auth/register', 'POST', {
      email: email.trim().toLowerCase(),
      password
    })
    if (response.ok) return (await response.json()) as WebSession
    await consumeResponse(response)
    if (response.status === 409) throw new Error(registerErrorCodes.existingAccount)
    if (response.status === 400) throw new Error(registerErrorCodes.weakPassword)
    throw new Error(registerErrorCodes.failed)
  })
}

async function requestSession(signal?: AbortSignal): Promise<Response | null> {
  return jsonRequest('/api/auth/me', 'GET', undefined, signal).catch(() => null)
}

async function allowsSessionRefresh(response: Response): Promise<boolean> {
  const error = (await response.json().catch(() => null)) as { code?: unknown } | null
  // El acceso de un registro en curso puede ser válido antes de que exista el perfil.
  return error?.code !== 'INVALID_CREDENTIALS'
}

function refreshSessionIfNeeded(signal?: AbortSignal): Promise<Response | 'refreshed' | null> {
  return withSessionCookieLock(async () => {
    const current = await requestSession(signal)
    if (current?.status !== 401) return current
    if (!(await allowsSessionRefresh(current)) || signal?.aborted) return null

    // Un POST ya enviado puede cambiar la cookie aunque su lectura original quede obsoleta.
    const renewed = await jsonRequest('/api/auth/refresh', 'POST', {}).catch(() => null)
    if (renewed === null) return null
    await consumeResponse(renewed)
    return renewed.ok ? 'refreshed' : null
  }, signal)
}

export async function readWebSession(
  { signal, refresh = true }: { signal?: AbortSignal; refresh?: boolean } = {}
): Promise<WebSession | null> {
  let response = await requestSession(signal)
  if (refresh && !signal?.aborted && response?.status === 401) {
    if (!(await allowsSessionRefresh(response))) return null
    try {
      const current = await refreshSessionIfNeeded(signal)
      if (signal?.aborted) return null
      response = current === 'refreshed' ? await requestSession(signal) : current
    } catch (error) {
      if (signal?.aborted) return null
      throw error
    }
  }
  if (signal?.aborted || response === null || response.status === 401) return null
  if (!response.ok) throw new Error('WEB_SESSION_CHECK_FAILED')
  return (await response.json()) as WebSession
}

export function logoutWebSession(): Promise<void> {
  return withSessionCookieLock(async () => {
    const response = await jsonRequest('/api/auth/logout', 'POST', {})
    await consumeResponse(response)
    if (!response.ok) throw new Error('WEB_LOGOUT_FAILED')
  })
}
