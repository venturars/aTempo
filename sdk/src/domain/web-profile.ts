import { normalizeEmail } from './email'
import type { InvitationStatus } from './invitation-status'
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

/** Perfil web de una cuenta activa o del modo de demo explícito. */
export function findWebProfile(input: {
  email: string
  person: {
    roles: readonly PersonRole[]
    invitationStatus?: InvitationStatus
  } | null
  allowDemo?: boolean
}): WebProfile | undefined {
  if (input.person !== null) {
    if (input.person.invitationStatus === 'pending') return undefined
    if (isOrganizationAdmin(input.person.roles)) return 'admin'
    if (isStudent(input.person.roles)) return 'student'
    if (isTeacher(input.person.roles)) return 'teacher'
    return undefined
  }
  return input.allowDemo === true ? findDemoWebProfile(input.email) : undefined
}

/** Perfil de quien se registra desde la web. */
export function getNewAccountWebProfile(): WebProfile {
  return 'admin'
}
