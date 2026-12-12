import { webSessionRevision } from '../../auth/webSession'
import { invalidateWebSession, useSessionStore } from '../../session/sessionStore'
import { clockTime } from '../attendanceStatus'
import { readClassCode } from '../classCode'
import { useStudentAttendancesStore } from '../history/studentAttendancesStore'
import { todayClass } from '../studentExample'
import type { StudentMessage } from '../studentMessage'

// Por qué no se ha podido registrar la llegada.
export type CheckInProblem =
  'wrong-class' | 'expired' | 'not-enrolled' | 'already-marked' | 'unavailable' | 'signed-out'

export type CheckInResult =
  { registered: true; sessionId: string | null } | { registered: false; message: StudentMessage }

export type CheckInOutcome =
  { result: CheckInResult } | { problem: CheckInProblem } | { discarded: true }

type CheckInSession = { sessionVersion: number; revision: string }

export function readCheckInSession(): CheckInSession {
  return {
    sessionVersion: useSessionStore.getState().sessionVersion,
    revision: webSessionRevision()
  }
}

function matchesCheckInSession({ sessionVersion, revision }: CheckInSession): boolean {
  const session = useSessionStore.getState()
  return (
    session.isReady &&
    session.sessionVersion === sessionVersion &&
    webSessionRevision() === revision
  )
}

export function isCurrentCheckInSession(session: CheckInSession): boolean {
  return !useSessionStore.getState().isLoggingOut && matchesCheckInSession(session)
}

function readAttendanceSessionId(response: Response): string | null {
  const sessionId = response.headers.get('X-Atempo-CheckIn-Session')
  if (!sessionId) return null
  try {
    return decodeURIComponent(sessionId)
  } catch {
    return null
  }
}

function readAttendanceSessionDate(response: Response): string | null {
  const date = response.headers.get('X-Atempo-CheckIn-Date')
  return date !== null && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

const checkInTimestamp =
  /^(\d{4}-\d{2}-(\d{2}))T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/i

function readCheckInTime(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const timestamp = value.replace(' ', 'T')
  const match = checkInTimestamp.exec(timestamp)
  if (match === null) return null
  // Date normaliza fechas como el 30 de febrero. Comprueba el día antes de aplicar el desfase.
  const [, calendarDate, day] = match
  if (new Date(calendarDate).getUTCDate() !== Number(day)) return null
  return Number.isNaN(Date.parse(timestamp)) ? null : value
}

type CheckInConfirmation = { checkedInAt: string } | 'already-marked' | 'unavailable'

function readCheckInConfirmation(
  httpStatus: 200 | 201,
  body: Record<string, unknown>
): CheckInConfirmation {
  const { status } = body
  if (status !== 'present' && status !== 'late' && status !== 'absent') return 'unavailable'
  if (body.updatedAt != null && readCheckInTime(body.updatedAt) === null) return 'unavailable'

  if (body.checkedInAt === null) return httpStatus === 200 ? 'already-marked' : 'unavailable'
  const checkedInAt = readCheckInTime(body.checkedInAt)
  if (checkedInAt === null || status === 'absent') return 'unavailable'
  return { checkedInAt }
}

// POST /check-ins (contrato v1): el servidor comprueba el código, la sesión abierta y la
// matrícula, y decide si es presente o tarde. La cookie de la sesión web identifica al alumno.
async function sendCheckIn(
  code: string,
  email: string
): Promise<
  | {
      created: boolean
      confirmation: CheckInConfirmation
      sessionId: string | null
      sessionDate: string | null
    }
  | CheckInProblem
  | 'session-changed'
> {
  let response: Response
  try {
    response = await fetch('/api/check-ins', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Atempo-Expected-Student': encodeURIComponent(email)
      },
      body: JSON.stringify({ code })
    })
  } catch {
    return 'unavailable'
  }
  if (response.status === 401) return 'signed-out'
  const json: unknown = await response.json().catch(() => null)
  const body = isJsonObject(json) ? json : {}
  if (response.status === 200 || response.status === 201) {
    return {
      created: response.status === 201,
      confirmation: readCheckInConfirmation(response.status, body),
      sessionId: readAttendanceSessionId(response),
      sessionDate: readAttendanceSessionDate(response)
    }
  }
  if (response.status === 409 && body.code === 'WEB_SESSION_CHANGED') return 'session-changed'
  if (response.status === 404 && body.code === 'STUDENT_NOT_ENROLLED') return 'not-enrolled'
  if (response.status === 400 && body.code === 'CHECK_IN_CODE_EXPIRED') return 'expired'
  if (response.status === 400) return 'wrong-class'
  return 'unavailable'
}

export async function checkInWithCode(
  payload: string,
  session: CheckInSession,
  isCurrentAttempt: () => boolean
): Promise<CheckInOutcome> {
  if (!isCurrentCheckInSession(session)) return { discarded: true }
  const { email, profile } = useSessionStore.getState()
  if (email === null) return { problem: 'signed-out' }
  const code = readClassCode(payload, todayClass.id)
  if (code === null) return { problem: 'wrong-class' }
  if (profile !== 'student') return { problem: 'signed-out' }

  const sent = await sendCheckIn(code, email)
  if (sent === 'session-changed') {
    if (useSessionStore.getState().sessionVersion === session.sessionVersion) {
      invalidateWebSession()
    }
    return { discarded: true }
  }
  if (!matchesCheckInSession(session)) return { discarded: true }
  const mayShowResult = isCurrentCheckInSession(session)
  if (typeof sent === 'string') return mayShowResult ? { problem: sent } : { discarded: true }
  if (!mayShowResult) {
    useStudentAttendancesStore.getState().refreshAfterCheckIn(null)
    return { discarded: true }
  }

  if (typeof sent.confirmation === 'string') {
    useStudentAttendancesStore.getState().refreshAfterCheckIn(null)
    return { problem: sent.confirmation }
  }
  const { checkedInAt } = sent.confirmation
  const receipt = {
    classId: todayClass.id,
    sessionId: sent.sessionId,
    date: sent.sessionDate ?? checkedInAt.slice(0, 10),
    arrival: clockTime(checkedInAt)
  }
  useStudentAttendancesStore.getState().refreshAfterCheckIn(isCurrentAttempt() ? receipt : null)
  const { arrival } = receipt
  if (sent.created) return { result: { registered: true, sessionId: sent.sessionId } }
  return {
    result: {
      registered: false,
      message: { key: 'checkIn.errors.alreadyInsideSince', time: arrival }
    }
  }
}
