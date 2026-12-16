import { app, ipcMain, safeStorage, shell, BrowserWindow } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { closeDatabase, openDatabase } from './database'
import {
  belongsToAdminOrganization,
  isAdminRequest,
  isContractRequest,
  sendRouterRequest,
  sendWithRefresh,
  type AccessTokenRenewal
} from './routerRequest'
import { parseInvitationLink } from './invitationLink'
import type {
  AuthCredentials,
  AuthLogoutResult,
  AuthPerson,
  AuthUser,
  InvitationFailure,
  InvitationPrompt,
  InvitationResult
} from '../preload/auth'
import type { RouterResponse } from '../preload/router'

type PendingInvitation = { prompt: InvitationPrompt; token: string | null }

let pendingInvitation: PendingInvitation | null = null
let nextInvitationId = 0
let processingInvitationId: number | null = null
let desktopReady = false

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
  const { id, organization_id, roles, invitation_status } = value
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
    ...(typeof value.first_name === 'string' ? { first_name: value.first_name } : {}),
    ...(typeof value.last_name === 'string' ? { last_name: value.last_name } : {}),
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
  return {
    email,
    ...(person ? { person } : {}),
    ...(body.demoAccount === true ? { demoAccount: true } : {})
  }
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

function readCredentials(input: unknown): AuthCredentials {
  if (
    !isRecord(input) ||
    typeof input.email !== 'string' ||
    typeof input.password !== 'string' ||
    input.email.trim() === '' ||
    input.password === ''
  )
    throw authError('INVALID_CREDENTIALS')
  return { email: normalizeAuthEmail(input.email), password: input.password }
}

async function requestLoginTokens(
  routerUrl: string,
  credentials: AuthCredentials
): Promise<{
  accessToken: string
  refreshToken?: string
}> {
  const result = await sendRouterRequest(
    routerUrl,
    null,
    { method: 'POST', path: '/auth/login', body: credentials },
    requestTimeout,
    'error'
  )
  if (result.kind === 'no-response') throw authError('AUTH_SERVICE_UNAVAILABLE')
  if (result.status === 401) throw authError('INVALID_CREDENTIALS')
  if (result.status !== 200) throw authError('AUTH_SERVICE_UNAVAILABLE')

  const { body } = result
  if (!isRecord(body) || typeof body.accessToken !== 'string' || body.accessToken === '') {
    throw authError('AUTH_RESPONSE_INVALID')
  }
  return {
    accessToken: body.accessToken,
    refreshToken:
      typeof body.refreshToken === 'string' && body.refreshToken !== ''
        ? body.refreshToken
        : undefined
  }
}

function invitationFailure(reason: InvitationFailure): InvitationResult {
  return { kind: 'failed', reason }
}

async function registerInvitedAccount(
  routerUrl: string,
  credentials: AuthCredentials
): Promise<InvitationResult> {
  const result = await sendRouterRequest(
    routerUrl,
    null,
    { method: 'POST', path: '/auth/invitations/register', body: credentials },
    requestTimeout,
    'error'
  )
  if (result.kind !== 'response') return invitationFailure('unavailable')
  if (result.status === 409) return invitationFailure('existing-account')
  if (result.status === 400) return invitationFailure('password-policy')
  return result.status === 201 ? { kind: 'registered' } : invitationFailure('unavailable')
}

async function redeemInvitation(
  routerUrl: string,
  credentials: AuthCredentials,
  invitation: { id: number; token: string }
): Promise<InvitationResult> {
  if (!isSecureStorageReady()) return invitationFailure('secure-storage')
  const sessionVersion = authSessionVersion
  const isCurrent = (): boolean =>
    invitation.id === pendingInvitation?.prompt.id && sessionVersion === authSessionVersion
  const { accessToken, refreshToken } = await requestLoginTokens(routerUrl, credentials)
  if (!isCurrent()) return invitationFailure('unavailable')

  const result = await sendRouterRequest(
    routerUrl,
    accessToken,
    { method: 'POST', path: '/auth/invitations/redeem', body: { token: invitation.token } },
    requestTimeout,
    'error'
  )
  if (result.kind !== 'response' || !isCurrent()) return invitationFailure('unavailable')
  const { status, body } = result
  const code = isRecord(body) ? body.code : undefined
  if (status === 401) return invitationFailure('credentials')
  if (status === 403) return invitationFailure('forbidden')
  if (status === 404 || status === 400) return invitationFailure('invalid-link')
  if (status === 409 && code === 'INVITATION_EXPIRED') return invitationFailure('expired')
  if (status === 409 && code === 'INVITATION_ALREADY_USED') return invitationFailure('used')

  const redeemedPerson = readPerson(body)
  const redeemedRole = redeemedPerson?.roles.find(
    (role) => role === 'teacher' || role === 'student'
  )
  if (
    status !== 200 ||
    redeemedPerson?.invitation_status !== 'active' ||
    redeemedRole === undefined
  ) {
    return invitationFailure('unavailable')
  }
  const currentUser = await sendRouterRequest(
    routerUrl,
    accessToken,
    { method: 'GET', path: '/auth/me' },
    requestTimeout,
    'error'
  )
  if (
    !isCurrent() ||
    currentUser.kind !== 'response' ||
    currentUser.status !== 200 ||
    !isRecord(currentUser.body) ||
    typeof currentUser.body.email !== 'string'
  ) {
    return invitationFailure('unavailable')
  }
  const email = normalizeAuthEmail(currentUser.body.email)
  const person = readPerson(currentUser.body.person)
  if (
    email !== credentials.email ||
    person?.invitation_status !== 'active' ||
    person.id !== redeemedPerson.id ||
    person.organization_id !== redeemedPerson.organization_id ||
    person.roles.length !== 1 ||
    person.roles[0] !== redeemedRole
  )
    return invitationFailure('unavailable')

  clearAuthSession()
  storeTokens(accessToken, refreshToken)
  authenticatedEmail = email
  pendingInvitation = null
  return { kind: 'accepted', user: { email, person } }
}

async function respondToInvitation(
  id: unknown,
  input: unknown,
  action: 'register' | 'accept'
): Promise<InvitationResult> {
  const invitation = pendingInvitation
  if (invitation === null || invitation.prompt.id !== id || invitation.token === null) {
    return invitationFailure('invalid-link')
  }
  if (processingInvitationId === invitation.prompt.id) return invitationFailure('unavailable')
  processingInvitationId = invitation.prompt.id
  try {
    const routerUrl = resolveApiRouterUrl()
    const credentials = readCredentials(input)
    if (action === 'register') return await registerInvitedAccount(routerUrl, credentials)
    return await redeemInvitation(routerUrl, credentials, {
      id: invitation.prompt.id,
      token: invitation.token
    })
  } catch (error) {
    return invitationFailure(
      error instanceof Error && error.message === 'INVALID_CREDENTIALS'
        ? 'credentials'
        : 'unavailable'
    )
  } finally {
    if (processingInvitationId === invitation.prompt.id) processingInvitationId = null
  }
}

function registerInvitationHandlers(): void {
  ipcMain.handle('invitation:current', () => pendingInvitation?.prompt ?? null)
  ipcMain.handle('invitation:dismiss', (_event, id: unknown) => {
    if (pendingInvitation?.prompt.id === id) pendingInvitation = null
  })
  ipcMain.handle('invitation:register', (_event, id: unknown, input: unknown) =>
    respondToInvitation(id, input, 'register')
  )
  ipcMain.handle('invitation:accept', (_event, id: unknown, input: unknown) =>
    respondToInvitation(id, input, 'accept')
  )
}

function registerAuthHandlers(): void {
  ipcMain.handle('auth:is-configured', () => apiRouterUrl !== '')

  ipcMain.handle('auth:login', async (_event, input: unknown): Promise<AuthUser> => {
    const routerUrl = resolveApiRouterUrl()
    if (!isSecureStorageReady()) throw authError('SECURE_STORAGE_UNAVAILABLE')
    const credentials = readCredentials(input)
    clearAuthSession()
    const sessionVersion = authSessionVersion
    const { accessToken, refreshToken } = await requestLoginTokens(routerUrl, credentials)
    return completeAuthenticatedSession(
      accessToken,
      credentials.email,
      sessionVersion,
      refreshToken
    )
  })

  ipcMain.handle(
    'auth:register',
    async (_event, credentials: AuthCredentials): Promise<AuthUser> => {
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

  // El código de la CLI solo abre la demo aislada.
  if (apiRouterUrl !== '' || flagValue('api-transport') === 'http') return undefined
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
  const transport = flagValue('api-transport') ?? (apiRouterUrl === '' ? undefined : 'http')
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

function focusMainWindow(): BrowserWindow | undefined {
  if (!desktopReady) return undefined
  const window = BrowserWindow.getAllWindows()[0]
  if (window === undefined) {
    createWindow()
    return undefined
  }
  if (window.isMinimized()) window.restore()
  window.focus()
  return window
}

function openDesktopLink(value: string): boolean {
  const link = parseInvitationLink(value)
  if (link === null) return false
  if (link.kind === 'open') {
    focusMainWindow()
    return true
  }

  const prompt: InvitationPrompt = {
    id: ++nextInvitationId,
    state: link.token === null ? 'invalid' : apiRouterUrl === '' ? 'unconfigured' : 'ready'
  }
  pendingInvitation = { prompt, token: prompt.state === 'ready' ? link.token : null }
  focusMainWindow()?.webContents.send('invitation:opened', prompt)
  return true
}

function startDesktopApp(): void {
  if (app.isPackaged) app.setAsDefaultProtocolClient('atempo')
  app.on('open-url', (event, url) => {
    event.preventDefault()
    openDesktopLink(url)
  })
  app.on('second-instance', (_event, argv) => {
    if (!argv.some(openDesktopLink)) focusMainWindow()
  })
  process.argv.some(openDesktopLink)

  void app.whenReady().then(() => {
    electronApp.setAppUserModelId('com.electron')
    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    openDatabase()
    registerAuthHandlers()
    registerInvitationHandlers()
    registerRouterHandlers()
    desktopReady = true
    if (BrowserWindow.getAllWindows().length === 0) createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

if (!app.isPackaged || app.requestSingleInstanceLock()) startDesktopApp()
else app.quit()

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
