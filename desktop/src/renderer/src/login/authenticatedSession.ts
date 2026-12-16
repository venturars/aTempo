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
  if (person?.invitation_status === 'pending') return null
  if (person == null && user.demoAccount === true && email === teacherDemoAccount.email) {
    session.startTeacherSession(email, teacherDemoAccount.name, {
      canOpenAdministration,
      demoTeacher: true
    })
    return 'teacher'
  }
  if (canOpenAdministration) {
    session.startSession('admin', email)
    return 'admin'
  }
  if (person?.invitation_status === 'active') {
    const displayName =
      [person.first_name, person.last_name].filter(Boolean).join(' ').trim() || email
    if (person.roles.includes('teacher')) {
      session.startTeacherSession(email, displayName)
      return 'teacher'
    }
    if (person.roles.includes('student')) {
      session.startStudentSession(email, 'router', displayName)
      return 'student'
    }
  }
  if (person == null && user.demoAccount === true && email === exampleStudent.email) {
    session.startStudentSession(email, 'router')
    return 'student'
  }
  return null
}
