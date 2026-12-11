import { create } from 'zustand'
import { useAdminStore } from '../admin/adminStore'
import { logoutWebSession, readWebSession, type WebProfile } from '../auth/webSession'
import type { TextKey } from '../lang/messages'
import { storageKeys } from '../storageKeys'
import { normalizeEmail } from '../student/studentExample'

const themeKey = storageKeys.theme
const legacySessionKey = storageKeys.session

if (typeof localStorage !== 'undefined') localStorage.removeItem(legacySessionKey)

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
  isLoggingOut: boolean
  logoutError: TextKey | ''
  setSession: (email: string, profile: WebProfile) => void
  clearSession: () => void
  revalidateSession: (invalidate?: boolean) => Promise<void>
  endStudentSession: () => Promise<boolean>
}

export function readTheme(): ThemeName {
  if (typeof localStorage === 'undefined') return 'atempo-oscuro'
  return localStorage.getItem(themeKey) === 'atempo-claro' ? 'atempo-claro' : 'atempo-oscuro'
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
      set({ ...signedOut, email: normalizeEmail(email), profile, isReady: true })
    },
    clearSession: () => {
      invalidateSession()
      set({ ...signedOut, isReady: true })
    },
    revalidateSession: async (invalidate = false) => {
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
      const session = await readWebSession({ signal: request.signal, refresh: !invalidate })
        .catch(() => null)
      if (started !== generation) return
      identityRequest = null
      if (session === null) {
        get().clearSession()
      } else if (get().email !== normalizeEmail(session.email) || get().profile !== session.profile) {
        get().setSession(session.email, session.profile)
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
