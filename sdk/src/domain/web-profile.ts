import { normalizeEmail } from './email'
import type { PersonRole } from './person-role'
import { isOrganizationAdmin } from './roles'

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

/**
 * Perfil web de una cuenta. La demo manda sobre el rol; fuera de ella,
 * entra en la administración quien administra una organización.
 */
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
  if (input.person !== null && isOrganizationAdmin(input.person.roles)) {
    return 'admin'
  }
  if (input.allowDemo === false && input.person?.roles.includes('student')) {
    return 'student'
  }
  return undefined
}

/** Perfil de quien se registra desde la web. */
export function getNewAccountWebProfile(): WebProfile {
  return 'admin'
}
