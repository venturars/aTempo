import type { ApiPerson } from '../shared/apiPerson'

export type WebProfile = 'admin' | 'student'

export type WebSession = {
  email: string
  profile: WebProfile
  person: ApiPerson | null
}

const loginErrorCode = 'WEB_LOGIN_FAILED'
const sessionCheckErrorCode = 'WEB_SESSION_CHECK_FAILED'
export const registerErrorCodes = {
  existingAccount: 'WEB_REGISTER_EXISTING_ACCOUNT',
  weakPassword: 'WEB_REGISTER_WEAK_PASSWORD',
  failed: 'WEB_REGISTER_FAILED'
} as const

const sessionChangeKey = 'atempo-web-session-change'
const sessionWriteLock = 'atempo-web-session-write'
const sessionLogoutLock = 'atempo-web-session-logout'
let lastSessionChange = ''
let sessionChannel: BroadcastChannel | null = null
let pendingSessionWrite: Promise<void> = Promise.resolve()
let pendingLogout: Promise<void> | null = null

export function webSessionRevision(): string {
  return `${readStoredSessionRevision() ?? ''}/${lastSessionChange}`
}

export function publishWebSessionChange(): string {
  const revision = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
  lastSessionChange = revision
  try {
    localStorage.setItem(sessionChangeKey, revision)
  } catch {
    // BroadcastChannel y la comprobación al volver a la pestaña siguen disponibles.
  }
  sessionChannel?.postMessage(revision)
  return webSessionRevision()
}

export function subscribeToWebSessionChanges(onChange: () => void): () => void {
  function notify(revision: unknown): void {
    if (typeof revision !== 'string' || revision === lastSessionChange) return
    lastSessionChange = revision
    onChange()
  }

  const onStorage = (event: StorageEvent): void => {
    if (event.key === sessionChangeKey) notify(readStoredSessionRevision() ?? event.newValue)
  }
  let channel: BroadcastChannel | null = null
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(sessionChangeKey)
      channel.addEventListener('message', (event: MessageEvent<unknown>) => notify(event.data))
    } catch {
      // Algunos contextos restringidos solo pueden comprobar la sesión al reanudarse.
    }
  }
  sessionChannel = channel
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener('storage', onStorage)
    channel?.close()
    if (sessionChannel === channel) sessionChannel = null
  }
}

function readStoredSessionRevision(): string | null {
  try {
    return localStorage.getItem(sessionChangeKey)
  } catch {
    return null
  }
}

function writeWebSession<T>(operation: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks !== undefined) {
    return Promise.resolve(navigator.locks.request(sessionWriteLock, operation))
  }
  const result = pendingSessionWrite.then(operation)
  pendingSessionWrite = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

function jsonRequest(path: string, method: 'POST' | 'GET', body?: unknown): Promise<Response> {
  return fetch(path, {
    method,
    credentials: 'include',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
}

export async function loginWebSession(
  email: string,
  password: string,
  onSession: (session: WebSession) => void
): Promise<void> {
  await pendingLogout?.catch(() => undefined)
  await writeWebSession(async () => {
    let response: Response
    try {
      response = await jsonRequest('/api/auth/login', 'POST', {
        email: email.trim().toLowerCase(),
        password
      })
    } catch {
      throw new Error(loginErrorCode)
    }
    if (!response.ok) throw new Error(loginErrorCode)
    const session = (await response.json()) as WebSession
    onSession(session)
    publishWebSessionChange()
  })
}

// Auth0 crea el acceso y el router deja la sesión web abierta, como en el login.
export async function registerWebSession(email: string, password: string): Promise<string> {
  await pendingLogout?.catch(() => undefined)
  return writeWebSession(async () => {
    let response: Response
    try {
      response = await jsonRequest('/api/auth/register', 'POST', {
        email: email.trim().toLowerCase(),
        password
      })
    } catch {
      throw new Error(registerErrorCodes.failed)
    }
    if (response.status === 409) throw new Error(registerErrorCodes.existingAccount)
    if (response.status === 400) throw new Error(registerErrorCodes.weakPassword)
    if (!response.ok) throw new Error(registerErrorCodes.failed)
    await response.arrayBuffer()
    return publishWebSessionChange()
  })
}

function assertCurrentRevision(revision: string): void {
  if (webSessionRevision() !== revision) throw new Error(sessionCheckErrorCode)
}

async function assertCanRefresh(revision: string): Promise<void> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  const status = await locks?.query()
  const remoteLogout = [...(status?.held ?? []), ...(status?.pending ?? [])].some(
    (lock) => lock.name === sessionLogoutLock
  )
  assertCurrentRevision(revision)
  if (pendingLogout !== null || remoteLogout) throw new Error(sessionCheckErrorCode)
}

export async function readWebSession(): Promise<WebSession | null> {
  const revision = webSessionRevision()
  const response = await jsonRequest('/api/auth/me', 'GET')
  if (!(await shouldRefreshWebSession(response))) return readSessionResponse(response, revision)
  if (pendingLogout !== null) throw new Error(sessionCheckErrorCode)

  return writeWebSession(async () => {
    assertCurrentRevision(revision)
    // Otra lectura pudo renovar la cookie mientras esta esperaba el bloqueo.
    const current = await jsonRequest('/api/auth/me', 'GET')
    if (!(await shouldRefreshWebSession(current))) return readSessionResponse(current, revision)
    await assertCanRefresh(revision)
    // La renovación no usa el AbortSignal de la lectura que la solicitó.
    const refreshed = await jsonRequest('/api/auth/refresh', 'POST', {})
    await refreshed.arrayBuffer()
    assertCurrentRevision(revision)
    if (refreshed.status === 401) return null
    if (!refreshed.ok) throw new Error(sessionCheckErrorCode)
    if (pendingLogout !== null) throw new Error(sessionCheckErrorCode)
    return readSessionResponse(await jsonRequest('/api/auth/me', 'GET'), revision)
  })
}

async function shouldRefreshWebSession(response: Response): Promise<boolean> {
  if (response.status !== 401) return false
  const body = (await response.json().catch(() => null)) as { code?: string } | null
  // El alta aún puede usar su cookie para crear la organización.
  return body?.code !== 'WEB_PROFILE_UNAVAILABLE'
}

async function readSessionResponse(
  response: Response,
  revision: string
): Promise<WebSession | null> {
  if (response.status === 401) {
    assertCurrentRevision(revision)
    return null
  }
  if (!response.ok) throw new Error(sessionCheckErrorCode)
  const session = (await response.json()) as WebSession
  assertCurrentRevision(revision)
  return session
}

export function logoutWebSession(onLogout: () => void): Promise<void> {
  if (pendingLogout !== null) return pendingLogout
  const revision = webSessionRevision()
  const logout = (): Promise<void> => writeWebSession(async () => {
    assertCurrentRevision(revision)
    const response = await jsonRequest('/api/auth/logout', 'POST', {})
    if (!response.ok) throw new Error('WEB_LOGOUT_FAILED')
    await response.arrayBuffer()
    onLogout()
    publishWebSessionChange()
  })
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  // El cierre anuncia su espera a las renovaciones en cola sin interrumpir la que escribe.
  const result = locks === undefined ? logout() : locks.request<void>(sessionLogoutLock, logout)
  const finalized = result.finally(() => {
    pendingLogout = null
  })
  pendingLogout = finalized
  return finalized
}
