import { app, ipcMain, safeStorage, shell, BrowserWindow } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { closeDatabase, openDatabase } from './database'
import {
  belongsToAdminOrganization,
  isAdminRequest,
  isContractRequest,
  sendWithRefresh,
  type AccessTokenRenewal
} from './routerRequest'
import type { AuthLogoutResult, AuthPerson, AuthUser } from '../preload/auth'
import type { RouterResponse } from '../preload/router'

type LoginCredentials = { email: string; password: string }

let encryptedAccessToken: Buffer | null = null
let encryptedRefreshToken: Buffer | null = null
let authSessionVersion = 0
let authenticatedEmail: string | null = null
let adminPerson: AuthPerson | null = null
let adminAccess = false
let adminAccessVersion = 0
let pendingRefresh: Promise<AccessTokenRenewal> | null = null

const apiRouterUrl = process.env.ATEMPO_API_ROUTER_URL?.replace(/\/$/, '') ?? ''
const requestTimeout = 10_000
const routerBudget = 9_500

function clearAuthSession(): void {
  authSessionVersion += 1
  authenticatedEmail = null
  adminPerson = null
  adminAccess = false
  encryptedAccessToken = null
  encryptedRefreshToken = null
  pendingRefresh = null
}

function normalizeAuthEmail(email: string): string {
  return email.trim().toLowerCase()
}

function authError(code: string): Error {
  return new Error(code)
}

function resolveApiRouterUrl(): string {
  if (apiRouterUrl === '') throw authError('AUTH_NOT_CONFIGURED')

  let url: URL
  try {
    url = new URL(apiRouterUrl)
  } catch {
    throw authError('AUTH_ROUTER_URL_UNSAFE')
  }

  const isLoopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)
  const usesSecureTransport = url.protocol === 'https:'
  const usesDevelopmentLoopback = url.protocol === 'http:' && isLoopback
  if (
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    (!usesSecureTransport && !usesDevelopmentLoopback)
  ) {
    throw authError('AUTH_ROUTER_URL_UNSAFE')
  }

  return url.toString().replace(/\/$/, '')
}

function isSecureStorageReady(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false
  return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'
}

function readEncryptedToken(encrypted: Buffer | null): string | null {
  if (encrypted === null) return null
  if (!isSecureStorageReady()) {
    clearAuthSession()
    return null
  }

  return safeStorage.decryptString(encrypted)
}

function readAccessToken(): string | null {
  return readEncryptedToken(encryptedAccessToken)
}

function readRefreshToken(): string | null {
  return readEncryptedToken(encryptedRefreshToken)
}

function storeTokens(accessToken: string, refreshToken?: string): void {
  encryptedAccessToken = safeStorage.encryptString(accessToken)
  encryptedRefreshToken =
    typeof refreshToken === 'string' && refreshToken !== ''
      ? safeStorage.encryptString(refreshToken)
      : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function refreshAccessToken(
  accessToken: string | null,
  sessionVersion: number,
  timeout = requestTimeout
): Promise<AccessTokenRenewal> {
  if (sessionVersion !== authSessionVersion) {
    return Promise.resolve({ kind: 'no-response', reason: 'network' })
  }
  if (timeout === 0) return Promise.resolve({ kind: 'no-response', reason: 'timeout' })
  const currentAccessToken = readAccessToken()
  if (currentAccessToken === null) return Promise.resolve({ kind: 'rejected' })
  if (currentAccessToken !== accessToken) {
    return Promise.resolve({ kind: 'renewed', token: currentAccessToken })
  }
  if (pendingRefresh !== null) {
    const { promise: waitForTimeout, resolve: resolveTimeout } =
      Promise.withResolvers<AccessTokenRenewal>()
    const timer = setTimeout(
      () => resolveTimeout({ kind: 'no-response', reason: 'timeout' }),
      timeout
    )
    return Promise.race([pendingRefresh, waitForTimeout]).finally(() => clearTimeout(timer))
  }
  const refreshToken = readRefreshToken()
  if (refreshToken === null) return Promise.resolve({ kind: 'rejected' })

  // Las peticiones de una misma sesión comparten la renovación del token.
  pendingRefresh = requestRefreshedToken(refreshToken, sessionVersion, timeout).finally(() => {
    if (sessionVersion === authSessionVersion) pendingRefresh = null
  })
  return pendingRefresh
}

async function requestRefreshedToken(
  refreshToken: string,
  sessionVersion: number,
  timeout: number
): Promise<AccessTokenRenewal> {
  let response: Response
  try {
    response = await fetch(`${resolveApiRouterUrl()}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      signal: AbortSignal.timeout(timeout)
    })
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    return { kind: 'no-response', reason: timedOut ? 'timeout' : 'network' }
  }

  if (response.status === 401) return { kind: 'rejected' }
  if (!response.ok) return { kind: 'no-response', reason: 'network' }
  const body: unknown = await response.json().catch(() => null)
  if (
    !isRecord(body) ||
    typeof body.token !== 'string' ||
    body.token === '' ||
    sessionVersion !== authSessionVersion
  ) {
    return { kind: 'no-response', reason: 'network' }
  }

  const nextRefresh =
    typeof body.refreshToken === 'string' && body.refreshToken !== ''
      ? body.refreshToken
      : refreshToken
  storeTokens(body.token, nextRefresh)
  return { kind: 'renewed', token: body.token }
}

function readPerson(value: unknown): AuthPerson | undefined {
  if (!isRecord(value)) return undefined
  const { id, organization_id, first_name, last_name, roles, invitation_status } = value
  if (
    typeof id !== 'string' ||
    !id ||
    typeof organization_id !== 'string' ||
    !organization_id ||
    !Array.isArray(roles) ||
    (invitation_status !== 'active' && invitation_status !== 'pending')
  )
    return undefined
  return {
    id,
    organization_id,
    ...(typeof first_name === 'string' ? { first_name } : {}),
    ...(typeof last_name === 'string' ? { last_name } : {}),
    roles: roles.filter(
      (role) => role === 'organization_admin' || role === 'teacher' || role === 'student'
    ),
    invitation_status
  }
}

async function requestCurrentUser(
  accessToken: string,
  allowRefresh = true
): Promise<AuthUser | null> {
  const sessionVersion = authSessionVersion
  const accessVersion = adminAccessVersion
  const response = await fetch(`${resolveApiRouterUrl()}/auth/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(requestTimeout)
  })

  if (sessionVersion !== authSessionVersion) return null
  if (accessVersion !== adminAccessVersion) throw authError('AUTH_SERVICE_UNAVAILABLE')
  if (response.status === 401) {
    if (allowRefresh) {
      const renewal = await refreshAccessToken(accessToken, sessionVersion)
      if (sessionVersion !== authSessionVersion) return null
      if (renewal.kind === 'no-response' || accessVersion !== adminAccessVersion) {
        throw authError('AUTH_SERVICE_UNAVAILABLE')
      }
      if (renewal.kind === 'renewed') return requestCurrentUser(renewal.token, false)
    }
    if (readAccessToken() !== accessToken) throw authError('AUTH_SERVICE_UNAVAILABLE')
    clearAuthSession()
    return null
  }
  if (!response.ok) throw authError('AUTH_SERVICE_UNAVAILABLE')

  const body: unknown = await response.json()
  if (sessionVersion !== authSessionVersion) return null
  if (accessVersion !== adminAccessVersion) throw authError('AUTH_SERVICE_UNAVAILABLE')
  if (!isRecord(body) || typeof body.email !== 'string' || body.email === '') {
    throw authError('AUTH_RESPONSE_INVALID')
  }

  const email = normalizeAuthEmail(body.email)
  if (email !== authenticatedEmail) {
    clearAuthSession()
    throw authError('AUTH_EMAIL_MISMATCH')
  }
  const person = readPerson(body.person)
  const currentAdmin = activeAdministrator(person)
  const stillHasAccess =
    currentAdmin !== undefined &&
    currentAdmin.id === adminPerson?.id &&
    currentAdmin.organization_id === adminPerson.organization_id
  if (adminAccess && !stillHasAccess) adminAccessVersion += 1
  adminAccess = stillHasAccess
  return person ? { email, person } : { email }
}

function activeAdministrator(person: AuthPerson | undefined): AuthPerson | undefined {
  if (person?.invitation_status === 'active' && person.roles.includes('organization_admin')) {
    return person
  }
  return undefined
}

async function completeAuthenticatedSession(
  accessToken: string,
  email: string,
  sessionVersion: number,
  refreshToken?: string
): Promise<AuthUser> {
  if (sessionVersion !== authSessionVersion) throw authError('INVALID_CREDENTIALS')
  storeTokens(accessToken, refreshToken)
  authenticatedEmail = normalizeAuthEmail(email)

  let user: AuthUser | null
  try {
    user = await requestCurrentUser(accessToken)
  } catch (error) {
    if (sessionVersion === authSessionVersion) clearAuthSession()
    if (error instanceof Error && error.message === 'AUTH_EMAIL_MISMATCH') throw error
    throw authError('AUTH_SERVICE_UNAVAILABLE')
  }
  if (user === null || sessionVersion !== authSessionVersion) throw authError('INVALID_CREDENTIALS')
  adminPerson = activeAdministrator(user.person) ?? null
  adminAccess = adminPerson !== null
  return user
}

function registerAuthHandlers(): void {
  ipcMain.handle('auth:is-configured', () => apiRouterUrl !== '')

  ipcMain.handle('auth:login', async (_event, credentials: LoginCredentials): Promise<AuthUser> => {
    const routerUrl = resolveApiRouterUrl()
    if (!isSecureStorageReady()) throw authError('SECURE_STORAGE_UNAVAILABLE')
    if (
      typeof credentials?.email !== 'string' ||
      typeof credentials.password !== 'string' ||
      credentials.email.trim() === '' ||
      credentials.password === ''
    ) {
      throw authError('INVALID_CREDENTIALS')
    }
    clearAuthSession()
    const sessionVersion = authSessionVersion

    let response: Response
    try {
      response = await fetch(`${routerUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials),
        signal: AbortSignal.timeout(requestTimeout)
      })
    } catch {
      throw authError('AUTH_SERVICE_UNAVAILABLE')
    }

    if (response.status === 401) throw authError('INVALID_CREDENTIALS')
    if (!response.ok) throw authError('AUTH_SERVICE_UNAVAILABLE')

    const body: unknown = await response.json()
    if (!isRecord(body) || typeof body.accessToken !== 'string' || body.accessToken === '') {
      throw authError('AUTH_RESPONSE_INVALID')
    }

    const refreshToken =
      typeof body.refreshToken === 'string' && body.refreshToken !== ''
        ? body.refreshToken
        : undefined
    return completeAuthenticatedSession(
      body.accessToken,
      credentials.email.trim().toLowerCase(),
      sessionVersion,
      refreshToken
    )
  })

  ipcMain.handle(
    'auth:register',
    async (_event, credentials: LoginCredentials): Promise<AuthUser> => {
      const routerUrl = resolveApiRouterUrl()
      if (!isSecureStorageReady()) throw authError('SECURE_STORAGE_UNAVAILABLE')
      if (
        typeof credentials?.email !== 'string' ||
        typeof credentials.password !== 'string' ||
        credentials.email.trim() === '' ||
        credentials.password === ''
      ) {
        throw authError('INVALID_CREDENTIALS')
      }
      clearAuthSession()
      const sessionVersion = authSessionVersion

      let response: Response
      try {
        response = await fetch(`${routerUrl}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(credentials),
          signal: AbortSignal.timeout(requestTimeout)
        })
      } catch {
        throw authError('AUTH_SERVICE_UNAVAILABLE')
      }

      if (response.status === 409) throw authError('USER_EXISTS')
      if (response.status === 400) throw authError('INVALID_SIGNUP')
      if (!response.ok) throw authError('AUTH_SERVICE_UNAVAILABLE')

      const body: unknown = await response.json()
      if (
        !isRecord(body) ||
        typeof body.token !== 'string' ||
        body.token === '' ||
        typeof body.refreshToken !== 'string' ||
        body.refreshToken === ''
      ) {
        throw authError('AUTH_RESPONSE_INVALID')
      }

      return completeAuthenticatedSession(
        body.token,
        credentials.email.trim().toLowerCase(),
        sessionVersion,
        body.refreshToken
      )
    }
  )

  ipcMain.handle('auth:me', async (): Promise<AuthUser | null> => {
    if (apiRouterUrl === '') return null
    const accessToken = readAccessToken()
    if (accessToken === null) return null

    return requestCurrentUser(accessToken)
  })

  ipcMain.handle('auth:logout', async (): Promise<AuthLogoutResult> => {
    let refreshToken: string | null
    try {
      refreshToken = readRefreshToken()
    } catch {
      return 'refresh-token-read-failed'
    } finally {
      clearAuthSession()
    }
    if (refreshToken === null) return

    const url = `${resolveApiRouterUrl()}/auth/logout`
    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
        signal: AbortSignal.timeout(requestTimeout)
      })
    } catch {
      console.error('AUTH_LOGOUT_NETWORK_ERROR')
      return
    }

    if (!response.ok) console.error('AUTH_LOGOUT_HTTP_ERROR')
  })
}

function registerRouterHandlers(): void {
  ipcMain.handle('api:request', async (_event, request: unknown): Promise<RouterResponse> => {
    if (!isContractRequest(request)) throw authError('API_REQUEST_INVALID')
    let routerUrl: string
    try {
      routerUrl = resolveApiRouterUrl()
    } catch {
      return { kind: 'no-response', reason: 'network' }
    }
    const accessToken = readAccessToken()
    const sessionVersion = authSessionVersion
    const accessVersion = adminAccessVersion
    const adminRequest = isAdminRequest(request)
    if (adminRequest && accessToken === null) {
      return { kind: 'response', status: 401, statusText: 'Unauthorized', body: null }
    }
    if (
      adminRequest &&
      (!adminAccess ||
        adminPerson === null ||
        !belongsToAdminOrganization(request, adminPerson.organization_id))
    ) {
      return { kind: 'response', status: 403, statusText: 'Forbidden', body: null }
    }
    let signedOut = false
    const isCurrent = (): boolean =>
      sessionVersion === authSessionVersion &&
      (!adminRequest || accessVersion === adminAccessVersion)
    const result = await sendWithRefresh(routerUrl, request, {
      accessToken,
      budget: routerBudget,
      refresh: (timeout) => refreshAccessToken(accessToken, sessionVersion, timeout),
      signOut: (rejectedToken) => {
        if (sessionVersion !== authSessionVersion || readAccessToken() !== rejectedToken) {
          return false
        }
        clearAuthSession()
        signedOut = true
        return true
      },
      isCurrent
    })
    if (!signedOut && !isCurrent()) return { kind: 'no-response', reason: 'network' }
    if (adminRequest && result.kind === 'response' && result.status === 403) {
      adminAccess = false
      adminAccessVersion += 1
    }
    return result
  })
}

function startupHash(): string | undefined {
  if (process.argv.includes('--dashboard')) {
    return '/student/dashboard'
  }

  if (process.argv.includes('--organization-dashboard')) {
    return '/organization/dashboard'
  }

  // Abre el login como lo abre el enlace del correo de invitación: --invitation=731905.
  const invitation = process.argv.find((arg) => arg.startsWith('--invitation='))
  const code = invitation?.slice('--invitation='.length) ?? ''
  if (/^[A-Za-z0-9-]+$/.test(code)) {
    return `/?invitation=${code}`
  }

  return undefined
}

function flagValue(name: string): string | undefined {
  const prefix = `--${name}=`
  const flag = process.argv.find((argument) => argument.startsWith(prefix))
  return flag?.slice(prefix.length)
}

function apiQuery(): Record<string, string> {
  const query: Record<string, string> = {}
  const fixture = flagValue('api-fixture')
  const transport =
    flagValue('api-transport') ??
    (fixture !== undefined ? 'mock' : apiRouterUrl ? 'http' : undefined)
  if (fixture !== undefined) {
    query.apiFixture = fixture
  }
  if (transport !== undefined) {
    query.apiTransport = transport
  }
  return query
}

function createWindow(): void {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 960,
    height: 720,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#141826',
    title: 'aTempo',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  const hash = startupHash()
  const query = apiQuery()
  const params = Object.entries(query)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join('&')

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    const search = params === '' ? '' : `?${params}`
    const rendererUrl =
      hash === undefined
        ? `${process.env['ELECTRON_RENDERER_URL']}${search}`
        : `${process.env['ELECTRON_RENDERER_URL']}${search}#${hash}`
    mainWindow.loadURL(rendererUrl)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'), { hash, query })
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(() => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.electron')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  openDatabase()
  registerAuthHandlers()
  registerRouterHandlers()
  createWindow()

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('will-quit', () => {
  clearAuthSession()
  closeDatabase()
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
