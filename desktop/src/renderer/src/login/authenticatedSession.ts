import type { AuthUser } from '../../../preload/auth'
import { usesHttpTransport } from '../api/transportMode'
import { useSessionStore, type Profile } from '../session/sessionStore'
import { normalizeEmail } from '../student/studentAccounts'
import { exampleStudent } from '../student/studentExample'
import { teacherDemoAccount } from './teacherDemoAccount'

export function startAuthenticatedSession(user: AuthUser): Profile | null {
  const session = useSessionStore.getState()
  const email = normalizeEmail(user.email)
  const person = user.person
  const canOpenAdministration =
    usesHttpTransport() &&
    person?.invitation_status === 'active' &&
    person.roles.includes('organization_admin')
  if (email === teacherDemoAccount.email) {
    session.startTeacherSession(email, teacherDemoAccount.name, canOpenAdministration)
    return 'teacher'
  }
  if (canOpenAdministration) {
    session.startSession('admin', email)
    return 'admin'
  }
  if (email === exampleStudent.email) {
    session.startStudentSession(email, 'router')
    return 'student'
  }
  return null
}
