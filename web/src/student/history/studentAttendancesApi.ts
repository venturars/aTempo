import { apiUrl } from '../../shared/apiUrl'
import { isValidEmail } from '../../shared/identity'
import { isAttendanceTimestamp } from '../attendanceStatus'
import { isStudentDate } from '../studentDate'

export type StudentAttendance = {
  sessionId: string
  date: string
  checkedInAt: string | null
  status: 'present' | 'late' | 'absent'
}

type StudentAttendancesResult =
  | { kind: 'ready'; attendances: StudentAttendance[] }
  | { kind: 'signed-out' }
  | { kind: 'identity-mismatch' }
  | { kind: 'identity-unavailable' }
  | { kind: 'error' }

function isStudentAttendance(value: unknown): value is StudentAttendance {
  if (typeof value !== 'object' || value === null) return false
  const { sessionId, date, checkedInAt, status } = value as Record<string, unknown>
  return (
    typeof sessionId === 'string' &&
    sessionId.length > 0 &&
    isStudentDate(date) &&
    (checkedInAt === null || isAttendanceTimestamp(checkedInAt)) &&
    (status === 'present' || status === 'late' || status === 'absent')
  )
}

export function identifiesAnotherStudent(encodedEmail: string | null, email: string): boolean {
  if (encodedEmail === null) return false
  try {
    const receivedEmail = decodeURIComponent(encodedEmail)
    return (
      receivedEmail !== email &&
      receivedEmail === receivedEmail.trim().toLowerCase() &&
      isValidEmail(receivedEmail) &&
      encodeURIComponent(receivedEmail) === encodedEmail
    )
  } catch {
    return false
  }
}

export async function listStudentAttendances(
  email: string,
  signal: AbortSignal
): Promise<StudentAttendancesResult> {
  try {
    const response = await fetch(apiUrl('/students/me/attendances'), {
      credentials: 'include',
      signal
    })
    if (response.status === 401) return { kind: 'signed-out' }
    if (!response.ok) return { kind: 'error' }
    const encodedEmail = response.headers.get('X-Atempo-Student-Email')
    if (encodedEmail !== encodeURIComponent(email)) {
      return {
        kind: identifiesAnotherStudent(encodedEmail, email)
          ? 'identity-mismatch'
          : 'identity-unavailable'
      }
    }
    const attendances: unknown = await response.json()
    if (!Array.isArray(attendances) || !attendances.every(isStudentAttendance)) {
      return { kind: 'error' }
    }
    return { kind: 'ready', attendances }
  } catch {
    return { kind: 'error' }
  }
}
