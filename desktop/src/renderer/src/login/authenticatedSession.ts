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
  if (person?.invitation_status === 'active') {
    const name = [person.first_name, person.last_name].filter(Boolean).join(' ').trim() || email
    const canOpenAdministration = usesHttpTransport() && person.roles.includes('organization_admin')
    if (person.roles.includes('teacher')) {
      session.startTeacherSession(email, name, { canOpenAdministration })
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
  }
  if (person != null || user.demoAccount !== true) return null
  if (email === teacherDemoAccount.email) {
    session.startTeacherSession(email, teacherDemoAccount.name, { demoTeacher: true })
    return 'teacher'
  }
  if (email === exampleStudent.email) {
    session.startStudentSession(email, 'router')
    return 'student'
  }
  return null
}
