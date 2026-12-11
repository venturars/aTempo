import type { AuthUser } from '../../../preload/auth'
import { usesHttpTransport } from '../api/transportMode'
import { useSessionStore, type Profile } from '../session/sessionStore'
import { exampleStudent } from '../student/studentExample'
import { teacherDemoAccount } from './teacherDemoAccount'

export function startAuthenticatedSession(user: AuthUser): Profile | null {
  const session = useSessionStore.getState()
  const person = user.person
  const canOpenAdministration =
    usesHttpTransport() &&
    person?.invitation_status === 'active' &&
    person.roles.includes('organization_admin')
  if (user.email === teacherDemoAccount.email) {
    session.startTeacherSession(user.email, teacherDemoAccount.name, canOpenAdministration)
    return 'teacher'
  }
  if (canOpenAdministration) {
    session.startSession('admin', user.email)
    return 'admin'
  }
  if (user.email === exampleStudent.email) {
    session.startStudentSession(user.email)
    return 'student'
  }
  return null
}
