import type { AuthUser } from '../../../preload/auth'
import { useSessionStore, type Profile } from '../session/sessionStore'
import { normalizeEmail } from '../student/studentAccounts'

export function startAuthenticatedSession(user: AuthUser): Profile | null {
  const { person } = user
  if (person?.invitation_status !== 'active') return null

  const session = useSessionStore.getState()
  const email = normalizeEmail(user.email)
  const canOpenAdministration = person.roles.includes('organization_admin')
  const name = [person.first_name, person.last_name].filter(Boolean).join(' ').trim() || email
  if (person.roles.includes('teacher')) {
    session.startTeacherSession(email, name, canOpenAdministration)
    return 'teacher'
  }
  if (canOpenAdministration) {
    session.startSession('admin', email)
    return 'admin'
  }
  if (person.roles.includes('student')) {
    session.startStudentSession(email, 'router', name)
    return 'student'
  }
  return null
}
