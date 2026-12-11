import { create } from 'zustand'

export type Profile = 'student' | 'teacher' | 'organization' | 'admin'

export type DashboardPath =
  '/student/dashboard' | '/teacher/panel' | '/organization/dashboard' | '/admin'

type SessionState = {
  profile: Profile | null
  email: string | null
  // Nombre que se enseña en el panel y que firma las correcciones. Solo lo tiene el profesor.
  name: string | null
  startSession: (profile: Profile, email: string) => void
  startStudentSession: (email: string) => void
  startTeacherSession: (email: string, name: string) => void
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

// Un login de Auth0 espera a que termine el logout anterior: si no, ese logout borraría el token nuevo.
export function afterPendingLogout(): Promise<void> {
  return pendingLogout
}

export const useSessionStore = create<SessionState>((set) => ({
  profile: null,
  email: null,
  name: null,
  startSession: (profile, email) => {
    set({ profile, email, name: null })
  },
  startStudentSession: (email) => {
    set({ profile: 'student', email, name: null })
  },
  startTeacherSession: (email, name) => {
    set({ profile: 'teacher', email, name })
  },
  endSession: () => {
    pendingLogout = pendingLogout
      .then(() => globalThis.window?.api?.auth.logout())
      .catch(() => {
        console.error('AUTH_LOGOUT_BRIDGE_ERROR')
      })
    set({ profile: null, email: null, name: null })
  },
  clearSession: () => {
    set({ profile: null, email: null, name: null })
  }
}))
