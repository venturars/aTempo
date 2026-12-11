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
  startSession: (profile: Profile, email: string) => void
  startStudentSession: (email: string) => void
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

let pendingLogout: Promise<unknown> = Promise.resolve()
const signedOutSession = { profile: null, email: null, name: null, canOpenAdministration: false }

// Un login de Auth0 espera a que termine el logout anterior: si no, ese logout borraría el token nuevo.
export function afterPendingLogout(): Promise<unknown> {
  return pendingLogout
}

export const useSessionStore = create<SessionState>((set) => ({
  ...signedOutSession,
  startSession: (profile, email) => {
    set({ profile, email, name: null, canOpenAdministration: profile === 'admin' })
  },
  startStudentSession: (email) => {
    set({ ...signedOutSession, profile: 'student', email })
  },
  startTeacherSession: (email, name, canOpenAdministration = false) => {
    set({ profile: 'teacher', email, name, canOpenAdministration })
  },
  endSession: () => {
    // En modo demo no hay token y el puente no hace nada; si falla, la sesión de la pantalla se cierra igual.
    pendingLogout =
      globalThis.window?.api?.auth.logout().catch(() => undefined) ?? Promise.resolve()
    set(signedOutSession)
  },
  clearSession: () => {
    set(signedOutSession)
  }
}))
