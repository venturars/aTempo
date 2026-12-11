import { create } from 'zustand'
import type { TextKey } from '../lang/messages'
import { storageKeys } from '../storageKeys'
import { normalizeEmail } from '../student/studentExample'
import { logoutWebSession, readWebSession } from '../auth/webSession'

const themeKey = storageKeys.theme
const legacySessionKey = storageKeys.session

try {
  localStorage.removeItem(legacySessionKey)
} catch {
  // La sesión actual se restaura con la cookie aunque el almacén local no esté disponible.
}

export type ThemeName = 'atempo-oscuro' | 'atempo-claro'

type SessionState = {
  email: string | null
  profile: 'student' | 'admin' | null
  sessionVersion: number
  isLoading: boolean
  isReady: boolean
  isLoggingOut: boolean
  logoutError: TextKey | ''
  setSession: (email: string, profile: 'student' | 'admin') => void
  clearSession: () => void
  setLoading: (isLoading: boolean) => void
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
  isLoading: false,
  isReady: false,
  isLoggingOut: false,
  logoutError: '',
  setSession: (email, profile) =>
    set((state) => ({
      email: normalizeEmail(email),
      profile,
      sessionVersion: state.sessionVersion + 1,
      isLoading: false,
      isReady: true,
      isLoggingOut: false,
      logoutError: ''
    })),
  clearSession: () =>
    set((state) => ({
      email: null,
      profile: null,
      sessionVersion: state.sessionVersion + 1,
      isLoading: false,
      isReady: true,
      isLoggingOut: false,
      logoutError: ''
    })),
  setLoading: (isLoading) => set({ isLoading, isReady: !isLoading }),
  endStudentSession: async () => {
    const { sessionVersion } = get()
    set({ isLoggingOut: true, logoutError: '' })
    try {
      await logoutWebSession()
      if (get().sessionVersion !== sessionVersion) return false
      get().clearSession()
      return true
    } catch {
      // Conserva la sesión visible si el router no confirma que borró la cookie.
      if (get().sessionVersion === sessionVersion) {
        set({ isLoggingOut: false, logoutError: 'account.errors.logoutFailed' })
      }
      return false
    }
  }
}))

export async function restoreStudentSession(): Promise<boolean> {
  const { email, sessionVersion } = useSessionStore.getState()
  const session = await readWebSession().catch(() => null)
  return (
    useSessionStore.getState().sessionVersion === sessionVersion &&
    session?.profile === 'student' &&
    normalizeEmail(session.email) === email
  )
}
