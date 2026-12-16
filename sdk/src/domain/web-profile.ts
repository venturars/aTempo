import { normalizeEmail } from './email'
import type { PersonRole } from './person-role'
import { isOrganizationAdmin, isStudent, isTeacher } from './roles'

export type WebProfile = 'admin' | 'student' | 'teacher'

const DEMO_WEB_PROFILES: Readonly<Record<string, WebProfile>> = {
  'profesor@atempo.test': 'admin',
  'ada.lopez@clase.test': 'student',
}

/** Perfil de una cuenta de demo, o `undefined` si el correo no es de demo. */
export function findDemoWebProfile(email: string): WebProfile | undefined {
  return DEMO_WEB_PROFILES[normalizeEmail(email)]
}

/** Perfil web de la ficha activa o de una cuenta de demo. */
export function findWebProfile(input: {
  email: string
  person: { roles: readonly PersonRole[] } | null
  allowDemo?: boolean
}): WebProfile | undefined {
  const demoProfile =
    input.allowDemo === false ? undefined : findDemoWebProfile(input.email)
  if (demoProfile !== undefined) {
    return demoProfile
  }
  if (input.person === null) return undefined
  const { roles } = input.person
  if (isOrganizationAdmin(roles)) return 'admin'
  if (isStudent(roles)) return 'student'
  if (isTeacher(roles)) return 'teacher'
  return undefined
}

/** Perfil de quien se registra desde la web. */
export function getNewAccountWebProfile(): WebProfile {
  return 'admin'
}
