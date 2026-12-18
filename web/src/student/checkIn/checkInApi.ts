import { webSessionRevision } from '../../auth/webSession'
import { apiUrl } from '../../shared/apiUrl'
import { invalidateWebSession, useSessionStore } from '../../session/sessionStore'
import { attendanceClockTime } from '../attendanceStatus'
import { codeForTarget, isScheduledSessionId } from '../classCode'
import { useStudentAttendancesStore } from '../history/studentAttendancesStore'
import { todayClass } from '../studentExample'
import { isStudentDate } from '../studentDate'
import type { StudentMessage } from '../studentMessage'
import {
  forgetSubmittedCheckIn,
  isActiveCheckIn,
  isCheckInExpired,
  rejectCheckIn,
  rememberSubmittedCheckIn,
  requireFreshCodeAfterRejectedPost,
  submittedCheckInsFor,
  type CheckInAttempt
} from './pendingCheckIn'

// Por qué no se ha podido registrar la llegada.
export type CheckInProblem =
  | 'wrong-class'
  | 'expired'
  | 'not-enrolled'
  | 'already-marked'
  | 'unavailable'
  | 'fresh-code-required'
  | 'signed-out'
  | 'session-changed'

export type CheckInResult =
  { registered: true; sessionId: string | null } | { registered: false; message: StudentMessage }

export type CheckInOutcome =
  { result: CheckInResult } | { problem: CheckInProblem } | { discarded: true }

type ConfirmedCheckIn = {
  checkedInAt: string
  status: 'present' | 'late'
  sessionId: string | null
  sessionDate: string | null
}
type CheckInAnswer = ConfirmedCheckIn | CheckInProblem | 'no-receipt'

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
  return isStudentDate(date) ? date : null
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
  body: Record<string, unknown>,
  expectedSessionId?: string
): ConfirmedCheckIn | CheckInProblem {
  const { status } = body
  if (status !== 'present' && status !== 'late' && status !== 'absent') return 'unavailable'
  if (body.updatedAt != null && readCheckInTime(body.updatedAt) === null) return 'unavailable'

  if (body.checkedInAt === null) return response.status === 200 ? 'already-marked' : 'unavailable'
  const checkedInAt = readCheckInTime(body.checkedInAt)
  if (checkedInAt === null || status === 'absent') return 'unavailable'
  const sessionId = readAttendanceSessionId(response)
  const sessionDate = readAttendanceSessionDate(response)
  if (
    (expectedSessionId !== undefined && sessionId !== expectedSessionId) ||
    (isScheduledSessionId(sessionId) && sessionDate === null)
  ) {
    return 'unavailable'
  }
  return { checkedInAt, status, sessionId, sessionDate }
}

async function requestCheckIn(
  path: '/check-ins' | '/check-ins/receipt',
  body: {
    expected_email: string
    attempt_id: string
    session_id?: string
    code?: string
    method?: 'manual' | 'qr'
  }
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
    answer: await readCheckInAnswer(response, path === '/check-ins/receipt', body.session_id)
  }
}

async function readCheckInAnswer(
  response: Response,
  isReceipt: boolean,
  sessionId?: string
): Promise<CheckInAnswer> {
  if (response.status === 401) return 'signed-out'
  const json: unknown = await response.json().catch(() => null)
  const body = isJsonObject(json) ? json : {}
  if (
    response.status === 409 &&
    (body.code === 'WEB_SESSION_CHANGED' || body.code === 'CHECK_IN_SESSION_CHANGED')
  )
    return 'session-changed'
  if (isReceipt) {
    if (response.status === 404 && body.code === 'CHECK_IN_RECEIPT_NOT_FOUND') return 'no-receipt'
    if (response.status !== 200 || body.checkedInAt == null || body.updatedAt == null)
      return 'unavailable'
    return readCheckInConfirmation(response, body, sessionId)
  }
  if (response.status === 200 || response.status === 201) {
    return readCheckInConfirmation(response, body, sessionId)
  }
  if (response.status === 404 && body.code === 'STUDENT_NOT_ENROLLED') return 'not-enrolled'
  if (response.status === 400 && body.code === 'CHECK_IN_CODE_EXPIRED') return 'expired'
  if (response.status === 400) return 'wrong-class'
  return 'unavailable'
}

// El servidor registra la llegada y el historial vuelve a consultar sus datos vigentes.
export async function checkInWithCode(
  attempt: CheckInAttempt,
  explicitRetry = false
): Promise<CheckInOutcome> {
  const { email, profile, isLoggingOut, isReady, sessionVersion } = useSessionStore.getState()
  if (
    attempt.rejected ||
    (attempt.submittedBy !== undefined && attempt.submittedBy !== email && email !== null)
  ) {
    if (attempt.submittedBy === undefined || attempt.submittedBy === email) rejectCheckIn(attempt)
    return { problem: 'session-changed' }
  }
  const code = codeForTarget(attempt, todayClass.id)
  if (code === null) return { problem: 'wrong-class' }
  if (email === null || profile !== 'student') return { problem: 'signed-out' }
  if (attempt.requiresFreshCode) return { problem: 'expired' }
  if (isLoggingOut || !isReady) return { discarded: true }
  if (attempt.submission?.generation !== sessionVersion) {
    const resuming = attempt.submittedBy === email
    attempt.submittedBy = email
    rememberSubmittedCheckIn(attempt)
    attempt.submission = {
      generation: sessionVersion,
      response: submitCheckIn(attempt, code, email, sessionVersion, resuming, explicitRetry)
    }
  }
  return attempt.submission.response
}

async function submitCheckIn(
  attempt: CheckInAttempt,
  code: string,
  email: string,
  sessionVersion: number,
  resuming: boolean,
  explicitRetry: boolean
): Promise<CheckInOutcome> {
  const revision = webSessionRevision()
  const identity = {
    expected_email: email,
    attempt_id: attempt.attemptId,
    session_id: attempt.sessionId
  }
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
  const canLookup = (): boolean =>
    matchesSession() &&
    !useSessionStore.getState().isLoggingOut &&
    useSessionStore.getState().profile === 'student' &&
    useSessionStore.getState().email === email
  const lookup = () => requestCheckIn('/check-ins/receipt', identity)
  let reply: { status: number; answer: CheckInAnswer } = {
    status: 0,
    answer: 'no-receipt'
  }
  let recoveredReceipt = false
  if (resuming) {
    reply = await lookup()
    // The original request may still be committing. Its code may already have
    // rotated, so retain the receipt reference and let the student retry lookup.
    if (reply.answer === 'no-receipt') {
      return { problem: explicitRetry && canRetry() ? 'fresh-code-required' : 'unavailable' }
    }
  }
  if (reply.answer === 'no-receipt' && canRetry()) {
    // Un recibo existente puede recuperarse tarde, pero un escaneo vencido no se reenvía.
    if (isCheckInExpired(attempt.scannedAt)) {
      return {
        result: {
          registered: false,
          message: { key: 'checkIn.errors.scanTooOld' }
        }
      }
    }
    reply = await requestCheckIn('/check-ins', {
      ...identity,
      code,
      ...(attempt.sessionId
        ? {
            method: attempt.scannerMode === 'code' ? ('manual' as const) : ('qr' as const)
          }
        : {})
    })
    // A direct 401 is rejected by the router before attendance can be written.
    // The code has no trusted expiry, so sign-in must ask for a fresh scan.
    if (reply.answer === 'signed-out') {
      requireFreshCodeAfterRejectedPost(attempt)
    }
    // El primer envío puede haberse confirmado entre la consulta y este reintento.
    if (
      (reply.answer === 'unavailable' ||
        (resuming &&
          (reply.status === 200 ||
            reply.answer === 'expired' ||
            reply.answer === 'wrong-class'))) &&
      canLookup()
    ) {
      const receipt = await lookup()
      if (receipt.answer !== 'no-receipt' && receipt.answer !== 'unavailable') {
        reply = receipt
        recoveredReceipt = typeof receipt.answer !== 'string'
      }
    }
  }

  const { status, answer } = reply
  if (answer === 'session-changed') {
    if (matchesSession()) {
      rejectCheckIn(attempt)
      invalidateWebSession()
    }
    return { discarded: true }
  }
  if (!matchesSession() || answer === 'no-receipt') return { discarded: true }

  const history = useStudentAttendancesStore.getState()
  if (typeof answer === 'string') {
    if (!resuming && answer !== 'unavailable' && answer !== 'signed-out')
      forgetSubmittedCheckIn(attempt)
    if (status === 200 || status === 201) history.refreshAfterCheckIn(null)
    return { problem: answer }
  }
  forgetSubmittedCheckIn(attempt)
  // Un fichaje confirmado actualiza el historial aunque el lector ya se haya cerrado.
  const receipt = {
    classId: useSessionStore.getState().demoStudent ? todayClass.id : null,
    sessionId: answer.sessionId,
    date: answer.sessionDate ?? answer.checkedInAt.slice(0, 10),
    arrival: attendanceClockTime(answer.checkedInAt, answer.sessionId),
    status: answer.status === 'present' ? ('presente' as const) : ('tarde' as const)
  }
  history.refreshAfterCheckIn(canRetry() ? receipt : null)
  if (useSessionStore.getState().isLoggingOut) return { discarded: true }
  if (status === 201 || resuming || recoveredReceipt) {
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

const pendingReceiptLookups = new Map<string, Promise<void>>()

// Reconcile submitted attempts without reopening the scanner or resending a code.
export async function recoverSubmittedReceipts(): Promise<void> {
  const { email, profile, isReady, isLoggingOut, sessionVersion } = useSessionStore.getState()
  if (!isReady || isLoggingOut || profile !== 'student' || email === null) return
  const revision = webSessionRevision()
  const current = (): boolean => {
    const state = useSessionStore.getState()
    return (
      state.isReady &&
      !state.isLoggingOut &&
      state.profile === 'student' &&
      state.email === email &&
      state.sessionVersion === sessionVersion &&
      webSessionRevision() === revision
    )
  }
  await Promise.all(
    submittedCheckInsFor(email).map(async (attempt) => {
      const key = JSON.stringify([email, sessionVersion, attempt.attemptId])
      if (pendingReceiptLookups.has(key)) return pendingReceiptLookups.get(key)
      const lookup = (async () => {
        if (!current()) return
        const { answer } = await requestCheckIn('/check-ins/receipt', {
          expected_email: email,
          attempt_id: attempt.attemptId,
          session_id: attempt.sessionId
        })
        if (!current() || typeof answer === 'string') return
        forgetSubmittedCheckIn(attempt)
        useStudentAttendancesStore.getState().refreshAfterCheckIn(null)
      })()
      pendingReceiptLookups.set(key, lookup)
      try {
        await lookup
      } finally {
        pendingReceiptLookups.delete(key)
      }
    })
  )
}
