import { identifiesAnotherStudent } from '../history/studentAttendancesApi'
import type { NoticeSubmission, StudentNotice } from './studentNotices'

const noticesPath = '/api/students/me/notices'

type StudentNoticesResult =
  | { kind: 'ready'; notices: StudentNotice[] }
  | { kind: 'signed-out' }
  | { kind: 'identity-mismatch' }
  | { kind: 'identity-unavailable' }
  | { kind: 'error' }

export type SubmitNoticeResult =
  'saved' | 'signed-out' | 'session-changed' | 'not-enrolled' | 'date-past' | 'error'

function isStudentNotice(value: unknown): value is StudentNotice {
  if (typeof value !== 'object' || value === null) return false
  const { id, kind, date, arrivalTime, reason, createdAt } = value as Record<string, unknown>
  return (
    typeof id === 'string' &&
    typeof date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    ((kind === 'late' && typeof arrivalTime === 'string') ||
      (kind === 'absence' && arrivalTime === null)) &&
    (reason === null || typeof reason === 'string') &&
    typeof createdAt === 'string'
  )
}

// El servidor los devuelve por fecha y, dentro de cada día, el último recibido primero.
export async function listStudentNotices(
  email: string,
  signal: AbortSignal
): Promise<StudentNoticesResult> {
  try {
    const response = await fetch(noticesPath, { credentials: 'include', signal })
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
    const notices: unknown = await response.json()
    if (!Array.isArray(notices) || !notices.every(isStudentNotice)) return { kind: 'error' }
    return { kind: 'ready', notices }
  } catch {
    return { kind: 'error' }
  }
}

async function readRejection(response: Response): Promise<SubmitNoticeResult> {
  const body: unknown = await response.json().catch(() => null)
  const code = typeof body === 'object' && body !== null && 'code' in body ? body.code : null
  if (code === 'WEB_SESSION_CHANGED') return 'session-changed'
  if (code === 'STUDENT_NOT_ENROLLED') return 'not-enrolled'
  if (code === 'NOTICE_DATE_PAST') return 'date-past'
  return 'error'
}

// Solo 200 y 201 dicen que el servidor tiene el aviso guardado.
export async function submitStudentNotice(
  email: string,
  { id, kind, date, arrivalTime, reason }: NoticeSubmission
): Promise<SubmitNoticeResult> {
  try {
    const response = await fetch(noticesPath, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id,
        kind,
        date,
        arrivalTime: arrivalTime ?? undefined,
        reason: reason ?? undefined,
        expected_email: email
      })
    })
    if (response.status === 200 || response.status === 201) return 'saved'
    if (response.status === 401) return 'signed-out'
    return await readRejection(response)
  } catch {
    return 'error'
  }
}
