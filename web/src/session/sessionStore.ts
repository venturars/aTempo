import { create } from 'zustand'
import { useAdminStore } from '../admin/adminStore'
import { SessionCoordinationError } from '../auth/sessionCookieLock'
import { logoutWebSession, readWebSession, type WebProfile } from '../auth/webSession'
import type { TextKey } from '../lang/messages'
import { storageKeys } from '../storageKeys'
import {
  discardScannerCheckInForOtherStudent,
  keepCheckInForLogin
} from '../student/checkIn/pendingCheckIn'
import { normalizeEmail } from '../student/studentExample'

const themeKey = storageKeys.theme
const legacySessionKey = storageKeys.session

try {
  localStorage.removeItem(legacySessionKey)
} catch {
  // La sesión actual se restaura con la cookie aunque el almacén local no esté disponible.
}

const sessionChanges =
  typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('atempo-web-session')
    : null
let generation = 0

export function getSessionGeneration(): number {
  return generation
}

export function notifySessionChanged(): void {
  sessionChanges?.postMessage(null)
}

export function subscribeToSessionChanges(onChange: () => void): () => void {
  sessionChanges?.addEventListener('message', onChange)
  return () => sessionChanges?.removeEventListener('message', onChange)
}

export type ThemeName = 'atempo-oscuro' | 'atempo-claro'

type SessionState = {
  email: string | null
  profile: WebProfile | null
  isReady: boolean
  sessionRestoreFailed: boolean
  checkInUnavailable: boolean
  isLoggingOut: boolean
  logoutError: TextKey | ''
  setSession: (email: string, profile: WebProfile) => void
  clearSession: () => void
  revalidateSession: (invalidate?: boolean, options?: { checkIn?: boolean }) => Promise<void>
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

export const useSessionStore = create<SessionState>((set, get) => {
  let identityRequest: AbortController | null = null
  const signedOut = {
    email: null,
    profile: null,
    sessionRestoreFailed: false,
    checkInUnavailable: false,
    isLoggingOut: false,
    logoutError: ''
  } as const

  function invalidateSession(): void {
    generation += 1
    identityRequest?.abort()
    identityRequest = null
    useAdminStore.getState().clear()
  }

  return {
    ...signedOut,
    isReady: false,
    setSession: (email, profile) => {
      invalidateSession()
      const normalizedEmail = normalizeEmail(email)
      discardScannerCheckInForOtherStudent(profile === 'student' ? normalizedEmail : null)
      set({ ...signedOut, email: normalizedEmail, profile, isReady: true })
    },
    clearSession: () => {
      invalidateSession()
      set({ ...signedOut, isReady: true })
    },
    revalidateSession: async (invalidate = false, { checkIn = false } = {}) => {
      if (invalidate) {
        invalidateSession()
        set({ ...signedOut, isReady: false })
      } else if (identityRequest !== null || get().isLoggingOut) {
        return
      }

      const started = generation
      const request = new AbortController()
      identityRequest = request
      // Tras una notificación, solo lee la cookie. Durante un registro aún puede faltar la organización.
      try {
        const session = await readWebSession({
          signal: request.signal,
          refresh: !invalidate,
          checkIn
        })
        if (started !== generation) return
        if (session === null) {
          keepCheckInForLogin()
          get().clearSession()
        } else if (
          get().email !== normalizeEmail(session.email) ||
          get().profile !== session.profile
        ) {
          get().setSession(session.email, session.profile)
        } else {
          set({ isReady: true, sessionRestoreFailed: false, checkInUnavailable: false })
        }
      } catch (error) {
        if (started !== generation || request.signal.aborted) return
        const coordinationFailed = error instanceof SessionCoordinationError
        if (!checkIn && !coordinationFailed) {
          get().clearSession()
          return
        }
        set({
          isReady: true,
          sessionRestoreFailed: !checkIn,
          checkInUnavailable: checkIn
        })
      } finally {
        if (identityRequest === request) identityRequest = null
      }
    },
    endStudentSession: async () => {
      const started = generation
      set({ isLoggingOut: true, logoutError: '' })
      try {
        await logoutWebSession()
        notifySessionChanged()
        if (started !== generation) {
          await get().revalidateSession(true)
          return get().profile === null
        }
        get().clearSession()
        return true
      } catch {
        if (started === generation)
          set({ isLoggingOut: false, logoutError: 'account.errors.logoutFailed' })
        return false
      }
    }
  }
})
