import { create } from 'zustand'
import type { TextKey } from '../lang/messages'
import { storageKeys } from '../storageKeys'
import { normalizeEmail } from '../student/studentExample'
import { logoutWebSession, readWebSession, type WebProfile } from '../auth/webSession'

const themeKey = storageKeys.theme
const legacySessionKey = storageKeys.session

try {
  localStorage.removeItem(legacySessionKey)
} catch {
  // La sesión actual se restaura con la cookie aunque el almacén local no esté disponible.
}

export type ThemeName = 'atempo-oscuro' | 'atempo-claro'

type RequiredVerification = {
  reason: 'invalidated' | 'restored' | 'identity-mismatch'
  failed: boolean
}

type SessionState = {
  email: string | null
  profile: WebProfile | null
  sessionVersion: number
  isReady: boolean
  needsVerification: boolean
  requiredVerification: RequiredVerification | null
  isLoggingOut: boolean
  logoutError: TextKey | ''
  setSession: (email: string, profile: WebProfile) => void
  clearSession: () => void
  endStudentSession: () => Promise<boolean>
}

export function readTheme(): ThemeName {
  try {
    if (localStorage.getItem(themeKey) === 'atempo-claro') return 'atempo-claro'
  } catch {
    // Si no se puede leer la preferencia, se usa el tema por defecto.
  }
  return 'atempo-oscuro'
}

export function applyTheme(theme: ThemeName): void {
  document.documentElement.setAttribute('data-theme', theme)
  localStorage.setItem(themeKey, theme)
}

export function toggleTheme(): void {
  applyTheme(readTheme() === 'atempo-claro' ? 'atempo-oscuro' : 'atempo-claro')
}

export const useSessionStore = create<SessionState>((set, get) => ({
  email: null,
  profile: null,
  sessionVersion: 0,
  isReady: false,
  needsVerification: false,
  requiredVerification: null,
  isLoggingOut: false,
  logoutError: '',
  setSession: (email, profile) =>
    set((state) => ({
      email: normalizeEmail(email),
      profile,
      sessionVersion: state.sessionVersion + 1,
      isReady: true,
      needsVerification: false,
      requiredVerification: null,
      isLoggingOut: false,
      logoutError: ''
    })),
  clearSession: () =>
    set((state) => ({
      email: null,
      profile: null,
      sessionVersion: state.sessionVersion + 1,
      isReady: true,
      needsVerification: false,
      requiredVerification: null,
      isLoggingOut: false,
      logoutError: ''
    })),
  endStudentSession: async () => {
    if (get().isLoggingOut) return false
    set({ isLoggingOut: true, logoutError: '' })
    try {
      await logoutWebSession(get().clearSession)
      return true
    } catch {
      // Conserva la sesión visible si el router no confirma que borró la cookie.
      if (get().isLoggingOut) {
        set({ isLoggingOut: false, logoutError: 'account.errors.logoutFailed' })
        if (get().needsVerification) void rehydrateWebSession()
      }
      return false
    }
  }
}))

type SessionVerification = 'current' | 'changed' | 'error' | 'stale'
let pendingVerification: {
  sessionVersion: number
  result: Promise<SessionVerification>
} | null = null

export function invalidateWebSession(): void {
  const reason = useSessionStore.getState().requiredVerification?.reason
  requireWebSessionVerification(reason === 'identity-mismatch' ? reason : 'invalidated')
}

export function verifyMismatchedWebSession(): void {
  requireWebSessionVerification('identity-mismatch')
}

export function verifyRestoredWebSession(): void {
  if (useSessionStore.getState().requiredVerification === null) {
    requireWebSessionVerification('restored')
  } else {
    void rehydrateWebSession()
  }
}

function requireWebSessionVerification(reason: RequiredVerification['reason']): void {
  useSessionStore.setState((state) => ({
    sessionVersion: state.sessionVersion + 1,
    isReady: false,
    needsVerification: true,
    requiredVerification: { reason, failed: false }
  }))
  void rehydrateWebSession()
}

export function rehydrateWebSession(): Promise<SessionVerification> {
  const { sessionVersion, isLoggingOut, requiredVerification } = useSessionStore.getState()
  if (isLoggingOut) return Promise.resolve('stale')
  if (pendingVerification?.sessionVersion === sessionVersion) return pendingVerification.result
  if (requiredVerification?.failed) {
    useSessionStore.setState({ requiredVerification: { ...requiredVerification, failed: false } })
  }

  const result = verifyWebSession(sessionVersion)
  pendingVerification = { sessionVersion, result }
  void result.then(() => {
    if (pendingVerification?.result === result) pendingVerification = null
  })
  return result
}

async function verifyWebSession(sessionVersion: number): Promise<SessionVerification> {
  try {
    const session = await readWebSession()
    const state = useSessionStore.getState()
    if (state.sessionVersion !== sessionVersion || state.isLoggingOut) return 'stale'
    const email = session === null ? null : normalizeEmail(session.email)
    if (state.email === email && state.profile === (session?.profile ?? null)) {
      if (state.requiredVerification?.reason === 'identity-mismatch') {
        useSessionStore.setState({
          requiredVerification: { reason: 'identity-mismatch', failed: true }
        })
        return 'error'
      }
      useSessionStore.setState({
        isReady: true,
        needsVerification: false,
        requiredVerification: null
      })
      return 'current'
    }
    if (session === null) state.clearSession()
    else state.setSession(session.email, session.profile)
    return 'changed'
  } catch {
    const state = useSessionStore.getState()
    if (state.sessionVersion !== sessionVersion || state.isLoggingOut) return 'stale'
    if (state.requiredVerification) {
      useSessionStore.setState({
        requiredVerification: { ...state.requiredVerification, failed: true }
      })
    } else {
      useSessionStore.setState({ isReady: true })
    }
    return 'error'
  }
}
