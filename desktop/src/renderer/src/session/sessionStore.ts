import { create } from 'zustand'

export type Profile = 'student' | 'teacher' | 'organization' | 'admin'

export type DashboardPath =
  '/student/dashboard' | '/teacher/panel' | '/organization/dashboard' | '/admin'

type TeacherSessionOptions = {
  canOpenAdministration?: boolean
  demoTeacher?: boolean
}

type SessionState = {
  profile: Profile | null
  email: string | null
  // Nombre que se enseña en el panel de una cuenta autenticada.
  name: string | null
  canOpenAdministration: boolean
  demoTeacher: boolean
  sessionVersion: number
  authConfigured: boolean | null
  routerStudentSession: number | null
  setAuthConfigured: (configured: boolean) => void
  startSession: (profile: Profile, email: string) => void
  startStudentSession: (email: string, source?: 'demo' | 'router', name?: string) => void
  startTeacherSession: (email: string, name: string, options?: TeacherSessionOptions) => void
  revokeAdministration: () => void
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
  canOpenAdministration: false,
  demoTeacher: false
}

export const useSessionStore = create<SessionState>((set, get) => ({
  ...emptySession,
  sessionVersion: 0,
  authConfigured: null,
  setAuthConfigured: (authConfigured) => set({ authConfigured }),
  startSession: (profile, email) => {
    set((state) => ({
      ...emptySession,
      profile,
      email,
      canOpenAdministration: profile === 'admin',
      sessionVersion: state.sessionVersion + 1
    }))
  },
  startStudentSession: (email, source = 'demo', name) => {
    const routerStudentSession = source === 'router' ? ++lastRouterStudentSession : null
    set((state) => ({
      ...emptySession,
      profile: 'student',
      email,
      name: name ?? null,
      routerStudentSession,
      sessionVersion: state.sessionVersion + 1
    }))
  },
  startTeacherSession: (
    email,
    name,
    { canOpenAdministration = false, demoTeacher = false } = {}
  ) => {
    set((state) => ({
      ...emptySession,
      profile: 'teacher',
      email,
      name,
      canOpenAdministration,
      demoTeacher,
      sessionVersion: state.sessionVersion + 1
    }))
  },
  revokeAdministration: () => {
    if (get().profile === 'admin') get().endSession()
    else set({ canOpenAdministration: false })
  },
  endSession: () => {
    pendingLogout = pendingLogout
      .then(() => globalThis.window?.api?.auth.logout())
      .catch(() => {
        console.error('AUTH_LOGOUT_BRIDGE_ERROR')
      })
    get().clearSession()
  },
  clearSession: () => {
    set((state) => ({ ...emptySession, sessionVersion: state.sessionVersion + 1 }))
  }
}))
