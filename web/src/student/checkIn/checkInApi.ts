import { webSessionRevision } from '../../auth/webSession'
import { apiUrl } from '../../shared/apiUrl'
import { invalidateWebSession, useSessionStore } from '../../session/sessionStore'
import { clockTime } from '../attendanceStatus'
import { readClassCode } from '../classCode'
import { useStudentAttendancesStore } from '../history/studentAttendancesStore'
import { todayClass } from '../studentExample'
import type { StudentMessage } from '../studentMessage'
import { isActiveCheckIn, type CheckInAttempt } from './pendingCheckIn'

// Por qué no se ha podido registrar la llegada.
export type CheckInProblem =
  'wrong-class' | 'expired' | 'not-enrolled' | 'already-marked' | 'unavailable' | 'signed-out'

export type CheckInResult =
  { registered: true; sessionId: string | null } | { registered: false; message: StudentMessage }

export type CheckInOutcome =
  { result: CheckInResult } | { problem: CheckInProblem } | { discarded: true }

type ConfirmedCheckIn = {
  checkedInAt: string
  sessionId: string | null
  sessionDate: string | null
}
type CheckInAnswer = ConfirmedCheckIn | CheckInProblem | 'no-receipt' | 'session-changed'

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

function readCheckInConfirmation(
  response: Response,
  body: Record<string, unknown>
): ConfirmedCheckIn | CheckInProblem {
  const { status } = body
  if (status !== 'present' && status !== 'late' && status !== 'absent') return 'unavailable'
  if (body.updatedAt != null && readCheckInTime(body.updatedAt) === null) return 'unavailable'

  if (body.checkedInAt === null) return response.status === 200 ? 'already-marked' : 'unavailable'
  const checkedInAt = readCheckInTime(body.checkedInAt)
  if (checkedInAt === null || status === 'absent') return 'unavailable'
  return {
    checkedInAt,
    sessionId: readAttendanceSessionId(response),
    sessionDate: readAttendanceSessionDate(response)
  }
}

async function requestCheckIn(
  path: '/check-ins' | '/check-ins/receipt',
  body: { expected_email: string; attempt_id: string; code?: string }
): Promise<{ status: number; answer: CheckInAnswer }> {
  let response: Response
  try {
    response = await fetch(apiUrl(path), {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Atempo-Expected-Student': encodeURIComponent(body.expected_email)
      },
      body: JSON.stringify(body)
    })
  } catch {
    return { status: 0, answer: 'unavailable' }
  }
  return {
    status: response.status,
    answer: await readCheckInAnswer(response, path === '/check-ins/receipt')
  }
}

async function readCheckInAnswer(response: Response, isReceipt: boolean): Promise<CheckInAnswer> {
  if (response.status === 401) return 'signed-out'
  const json: unknown = await response.json().catch(() => null)
  const body = isJsonObject(json) ? json : {}
  if (response.status === 409 && body.code === 'WEB_SESSION_CHANGED') return 'session-changed'
  if (isReceipt) {
    if (response.status === 404 && body.code === 'CHECK_IN_RECEIPT_NOT_FOUND') return 'no-receipt'
    if (response.status !== 200 || body.checkedInAt == null || body.updatedAt == null)
      return 'unavailable'
    return readCheckInConfirmation(response, body)
  }
  if (response.status === 200 || response.status === 201) {
    return readCheckInConfirmation(response, body)
  }
  if (response.status === 404 && body.code === 'STUDENT_NOT_ENROLLED') return 'not-enrolled'
  if (response.status === 400 && body.code === 'CHECK_IN_CODE_EXPIRED') return 'expired'
  if (response.status === 400) return 'wrong-class'
  return 'unavailable'
}

// El servidor registra la llegada y el historial vuelve a consultar sus datos vigentes.
export async function checkInWithCode(attempt: CheckInAttempt): Promise<CheckInOutcome> {
  const { email, profile, isLoggingOut, isReady, sessionVersion, demoStudent } =
    useSessionStore.getState()
  const code = demoStudent
    ? readClassCode(attempt.code, todayClass.id)
    : /^\d{6}$/.test(attempt.code.trim())
      ? attempt.code.trim()
      : null
  if (code === null) return { problem: 'wrong-class' }
  if (email === null || profile !== 'student') return { problem: 'signed-out' }
  if (isLoggingOut || !isReady) return { discarded: true }
  if (attempt.submittedBy !== undefined && attempt.submittedBy !== email) return { discarded: true }
  if (attempt.submission?.generation !== sessionVersion) {
    const resuming = attempt.submittedBy === email
    attempt.submittedBy = email
    attempt.submission = {
      generation: sessionVersion,
      response: submitCheckIn(attempt, code, email, sessionVersion, resuming)
    }
  }
  return attempt.submission.response
}

async function submitCheckIn(
  attempt: CheckInAttempt,
  code: string,
  email: string,
  sessionVersion: number,
  resuming: boolean
): Promise<CheckInOutcome> {
  const revision = webSessionRevision()
  const identity = { expected_email: email, attempt_id: attempt.attemptId }
  const matchesSession = (): boolean => {
    const session = useSessionStore.getState()
    return (
      session.isReady &&
      session.sessionVersion === sessionVersion &&
      webSessionRevision() === revision
    )
  }
  const canRetry = (): boolean =>
    matchesSession() && !useSessionStore.getState().isLoggingOut && isActiveCheckIn(attempt)
  const lookup = () => requestCheckIn('/check-ins/receipt', identity)
  let reply: { status: number; answer: CheckInAnswer } = {
    status: 0,
    answer: 'no-receipt'
  }
  if (resuming) reply = await lookup()
  if (reply.answer === 'no-receipt' && canRetry()) {
    reply = await requestCheckIn('/check-ins', { ...identity, code })
    // El primer envío puede haberse confirmado entre la consulta y este reintento.
    if (
      resuming &&
      (reply.status === 200 || reply.answer === 'expired' || reply.answer === 'wrong-class') &&
      canRetry()
    ) {
      const receipt = await lookup()
      if (receipt.answer !== 'no-receipt') reply = receipt
    }
  }

  const { status, answer } = reply
  if (answer === 'session-changed') {
    if (useSessionStore.getState().sessionVersion === sessionVersion) invalidateWebSession()
    return { discarded: true }
  }
  if (!matchesSession() || answer === 'no-receipt') return { discarded: true }

  const history = useStudentAttendancesStore.getState()
  if (typeof answer === 'string') {
    if (status === 200 || status === 201) history.refreshAfterCheckIn(null)
    return { problem: answer }
  }
  // Un fichaje confirmado actualiza el historial aunque el lector ya se haya cerrado.
  const receipt = {
    classId: useSessionStore.getState().demoStudent ? todayClass.id : null,
    sessionId: answer.sessionId,
    date: answer.sessionDate ?? answer.checkedInAt.slice(0, 10),
    arrival: clockTime(answer.checkedInAt)
  }
  history.refreshAfterCheckIn(canRetry() ? receipt : null)
  if (useSessionStore.getState().isLoggingOut) return { discarded: true }
  if (status === 201 || resuming) {
    return { result: { registered: true, sessionId: receipt.sessionId } }
  }
  return {
    result: {
      registered: false,
      message: {
        key: 'checkIn.errors.alreadyInsideSince',
        time: receipt.arrival
      }
    }
  }
}
