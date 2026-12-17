import { normalizeEmail } from './email'
import type { InvitationStatus } from './invitation-status'
import type { PersonRole } from './person-role'
import { isOrganizationAdmin, isStudent } from './roles'

/** Web a la que entra una cuenta: administración o alumnado. */
export type WebProfile = 'admin' | 'student'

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
  if (input.allowDemo === true) {
    const demoProfile = findDemoWebProfile(input.email)
    if (demoProfile !== undefined) return demoProfile
  }
  if (input.person === null || input.person.invitationStatus === 'pending')
    return undefined
  if (isOrganizationAdmin(input.person.roles)) return 'admin'
  if (isStudent(input.person.roles)) return 'student'
  return undefined
}

/** Perfil de quien se registra desde la web. */
export function getNewAccountWebProfile(): WebProfile {
  return 'admin'
}
