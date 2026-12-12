import type { ApiPerson } from '../shared/apiPerson'
import { withSessionCookieLock } from './sessionCookieLock'

export type WebProfile = 'admin' | 'student'

export type WebSession = {
  email: string
  profile: WebProfile
  person: ApiPerson | null
}

export const invalidLoginErrorCode = 'WEB_LOGIN_INVALID_CREDENTIALS'
export const registerErrorCodes = {
  existingAccount: 'WEB_REGISTER_EXISTING_ACCOUNT',
  weakPassword: 'WEB_REGISTER_WEAK_PASSWORD',
  failed: 'WEB_REGISTER_FAILED'
} as const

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
    keepalive: false,
    signal,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
}

async function consumeResponse(response: Response): Promise<void> {
  await response.arrayBuffer().catch(() => undefined)
}

export async function loginWebSession(
  email: string,
  password: string,
  onCookieChange: () => void
): Promise<WebSession | null> {
  let cookiesConfirmed = false
  try {
    return await withSessionCookieLock(async (signal) => {
      const response = await jsonRequest(
        '/api/auth/login', 'POST', { email: email.trim().toLowerCase(), password }, signal
      )
      if (!response.ok) {
        await consumeResponse(response)
        throw new Error(response.status === 401 ? invalidLoginErrorCode : 'WEB_LOGIN_FAILED')
      }
      cookiesConfirmed = true
      onCookieChange()
      const session = (await response.json()) as WebSession | null
      if (typeof session?.email !== 'string') return null
      return session.profile === 'admin' || session.profile === 'student' ? session : null
    })
  } catch (error) {
    // Las cookies ya cambiaron aunque se pierda el cuerpo. El llamador comprueba la identidad vigente.
    if (cookiesConfirmed) return null
    throw error
  }
}

// Crear cuenta: Auth0 crea el acceso y el router deja la sesión web abierta, como en el login.
export function registerWebSession(
  email: string,
  password: string,
  onCookieChange: () => void
): Promise<void> {
  return withSessionCookieLock(async (signal) => {
    const response = await jsonRequest(
      '/api/auth/register', 'POST', { email: email.trim().toLowerCase(), password }, signal
    )
    if (response.ok) onCookieChange()
    await response.body?.cancel().catch(() => undefined)
    if (response.ok) return
    if (response.status === 409) throw new Error(registerErrorCodes.existingAccount)
    if (response.status === 400) throw new Error(registerErrorCodes.weakPassword)
    throw new Error(registerErrorCodes.failed)
  })
}

function sessionCheckError(): Error {
  return new Error('WEB_SESSION_CHECK_FAILED')
}

async function errorCode(response: Response): Promise<unknown> {
  const error = (await response.json().catch(() => null)) as { code?: unknown } | null
  return error?.code
}

async function requestSession(checkIn: boolean, signal?: AbortSignal): Promise<Response | null> {
  try {
    if (checkIn) {
      const session = await jsonRequest('/api/auth/check-in-session', 'POST', undefined, signal)
      if (session.status !== 403) return session
      if (await errorCode(session) !== 'CHECK_IN_STUDENT_REQUIRED') throw sessionCheckError()
    }
    return await jsonRequest('/api/auth/me', 'GET', undefined, signal)
  } catch {
    if (checkIn && !signal?.aborted) throw sessionCheckError()
    return null
  }
}

async function allowsSessionRefresh(response: Response, checkIn: boolean): Promise<boolean> {
  const code = await errorCode(response)
  if (checkIn && code !== 'INVALID_TOKEN' && code !== 'INVALID_CREDENTIALS') {
    throw sessionCheckError()
  }
  // El acceso de un registro en curso puede ser válido antes de que exista el perfil.
  return code !== 'INVALID_CREDENTIALS'
}

function refreshSessionIfNeeded(
  checkIn: boolean,
  signal?: AbortSignal
): Promise<Response | 'refreshed' | null> {
  return withSessionCookieLock(async (operationSignal) => {
    const readSignal = signal ? AbortSignal.any([signal, operationSignal]) : operationSignal
    const current = await requestSession(checkIn, readSignal)
    if (current?.status !== 401) return current
    if (!(await allowsSessionRefresh(current, checkIn)) || readSignal.aborted) return null

    // Un POST ya enviado puede cambiar la cookie aunque su lectura original quede obsoleta.
    const renewed = await jsonRequest('/api/auth/refresh', 'POST', {}, operationSignal).catch(() => {
      if (checkIn) throw sessionCheckError()
      return null
    })
    if (renewed === null) return null
    if (checkIn && renewed.status === 401) {
      const code = await errorCode(renewed)
      // El router borra las cookies si falla la renovación o si el acceso renovado no vale.
      if (
        code === 'INVALID_REFRESH_TOKEN' ||
        code === 'INVALID_CREDENTIALS' ||
        code === 'INVALID_TOKEN'
      ) {
        return null
      }
      throw sessionCheckError()
    }
    await consumeResponse(renewed)
    if (checkIn && !renewed.ok) throw sessionCheckError()
    return renewed.ok ? 'refreshed' : null
  }, signal)
}

export async function readWebSession(
  { signal, refresh = true, checkIn = false }: {
    signal?: AbortSignal
    refresh?: boolean
    checkIn?: boolean
  } = {}
): Promise<WebSession | null> {
  let response = await requestSession(checkIn, signal)
  if (refresh && !signal?.aborted && response?.status === 401) {
    try {
      if (!(await allowsSessionRefresh(response, checkIn))) return null
      const current = await refreshSessionIfNeeded(checkIn, signal)
      if (signal?.aborted) return null
      response = current === 'refreshed' ? await requestSession(checkIn, signal) : current
    } catch (error) {
      if (signal?.aborted) return null
      throw error
    }
  }
  if (signal?.aborted || response === null) return null
  if (response.status === 401) {
    if (checkIn) await allowsSessionRefresh(response, true)
    return null
  }
  if (!response.ok) throw sessionCheckError()
  return (await response.json()) as WebSession
}

export function logoutWebSession(): Promise<void> {
  return withSessionCookieLock(async (signal) => {
    const response = await jsonRequest('/api/auth/logout', 'POST', {}, signal)
    // Las cabeceras confirman el borrado de las cookies. Cancela el cuerpo antes de soltar la exclusión.
    await response.body?.cancel().catch(() => undefined)
    if (!response.ok) throw new Error('WEB_LOGOUT_FAILED')
  })
}
