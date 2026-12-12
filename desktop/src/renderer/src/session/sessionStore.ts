import { create } from 'zustand'

export type Profile = 'student' | 'teacher' | 'organization' | 'admin'

export type DashboardPath =
  '/student/dashboard' | '/teacher/panel' | '/organization/dashboard' | '/admin'

type SessionState = {
  profile: Profile | null
  email: string | null
  // Nombre que se enseña en el panel y que firma las correcciones. Solo lo tiene el profesor.
  name: string | null
  canOpenAdministration: boolean
  authConfigured: boolean | null
  routerStudentSession: number | null
  setAuthConfigured: (configured: boolean) => void
  startSession: (profile: Profile, email: string) => void
  startStudentSession: (email: string, source?: 'demo' | 'router') => void
  startTeacherSession: (email: string, name: string, canOpenAdministration?: boolean) => void
  // Salir desde la app: cierra la sesión y borra el token de Auth0 si lo hay.
  endSession: () => void
  // Remove the renderer profile when Auth0 authentication expires.
  clearSession: () => void
}

const dashboardPaths: Record<Profile, DashboardPath> = {
  student: '/student/dashboard',
  teacher: '/teacher/panel',
  organization: '/organization/dashboard',
  admin: '/admin'
}

export function dashboardPathForProfile(profile: Profile): DashboardPath {
  return dashboardPaths[profile]
}

let pendingLogout: Promise<void> = Promise.resolve()
let lastRouterStudentSession = 0

// Un login de Auth0 espera a que termine el logout anterior: si no, ese logout borraría el token nuevo.
export function afterPendingLogout(): Promise<void> {
  return pendingLogout
}

const emptySession = {
  profile: null,
  email: null,
  name: null,
  routerStudentSession: null,
  canOpenAdministration: false
}

export const useSessionStore = create<SessionState>((set) => ({
  ...emptySession,
  authConfigured: null,
  setAuthConfigured: (authConfigured) => set({ authConfigured }),
  startSession: (profile, email) => {
    set({ ...emptySession, profile, email, canOpenAdministration: profile === 'admin' })
  },
  startStudentSession: (email, source = 'demo') => {
    const routerStudentSession = source === 'router' ? ++lastRouterStudentSession : null
    set({ ...emptySession, profile: 'student', email, routerStudentSession })
  },
  startTeacherSession: (email, name, canOpenAdministration = false) => {
    set({ ...emptySession, profile: 'teacher', email, name, canOpenAdministration })
  },
  endSession: () => {
    pendingLogout = pendingLogout
      .then(() => globalThis.window?.api?.auth.logout())
      .catch(() => {
        console.error('AUTH_LOGOUT_BRIDGE_ERROR')
      })
    set(emptySession)
  },
  clearSession: () => {
    set(emptySession)
  }
}))
