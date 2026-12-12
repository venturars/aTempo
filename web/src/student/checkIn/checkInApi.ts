import { getSessionGeneration, useSessionStore } from '../../session/sessionStore'
import { readClassCode } from '../classCode'
import { todayClass } from '../studentExample'
import { recordConfirmedArrival, type CheckInResult } from '../studentAccounts'
import type { CheckInAttempt } from './pendingCheckIn'

// Por qué no se ha podido registrar la llegada.
export type CheckInProblem =
  'wrong-class' | 'expired' | 'not-enrolled' | 'already-marked' | 'unavailable' | 'signed-out'

export type CheckInOutcome = { result: CheckInResult } | { problem: CheckInProblem }

type ConfirmedCheckIn = {
  checkedInAt: Date
  status: 'present' | 'late'
  updatedAt: number | null
}

type CheckInAnswer = ConfirmedCheckIn | CheckInProblem | 'no-receipt'

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

const checkInTimestamp =
  /^(\d{4}-\d{2}-(\d{2}))T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i

function readCheckInTime(value: unknown): Date | null {
  if (typeof value !== 'string') return null
  const timestamp = value.replace(' ', 'T')
  const match = checkInTimestamp.exec(timestamp)
  if (match === null) return null
  // Date normaliza fechas como el 30 de febrero. Comprueba el día antes de aplicar el desfase.
  const [, calendarDate, day] = match
  if (new Date(calendarDate).getUTCDate() !== Number(day)) return null
  const time = new Date(timestamp)
  return Number.isNaN(time.getTime()) ? null : time
}

function readCheckInConfirmation(
  httpStatus: 200 | 201,
  body: Record<string, unknown>
): ConfirmedCheckIn | CheckInProblem {
  const { status } = body
  if (status !== 'present' && status !== 'late' && status !== 'absent') return 'unavailable'
  const updatedAt = readCheckInTime(body.updatedAt)
  if (body.updatedAt != null && updatedAt === null) return 'unavailable'

  if (body.checkedInAt === null) return httpStatus === 200 ? 'already-marked' : 'unavailable'
  const checkedInAt = readCheckInTime(body.checkedInAt)
  if (checkedInAt === null || status === 'absent') return 'unavailable'
  return { checkedInAt, status, updatedAt: updatedAt?.getTime() ?? null }
}

// POST /check-ins (contrato v1): el servidor comprueba el código, la sesión abierta y la
// matrícula, y decide si es presente o tarde. La cookie de la sesión web identifica al alumno.
async function requestCheckIn(
  path: '/api/check-ins' | '/api/check-ins/receipt',
  body: { expected_email: string; attempt_id: string; code?: string }
): Promise<{ status: number; answer: CheckInAnswer }> {
  let response: Response
  try {
    response = await fetch(path, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
  } catch {
    return { status: 0, answer: 'unavailable' }
  }
  return {
    status: response.status,
    answer: await readCheckInAnswer(response, path === '/api/check-ins/receipt')
  }
}

async function readCheckInAnswer(response: Response, isReceipt: boolean): Promise<CheckInAnswer> {
  if (response.status === 401) return 'signed-out'
  const json: unknown = await response.json().catch(() => null)
  const body = isJsonObject(json) ? json : {}
  if (isReceipt) {
    if (response.status === 404 && body.code === 'CHECK_IN_RECEIPT_NOT_FOUND') return 'no-receipt'
    if (response.status !== 200 || body.checkedInAt == null || body.updatedAt == null)
      return 'unavailable'
    return readCheckInConfirmation(200, body)
  }
  if (response.status === 200 || response.status === 201) {
    return readCheckInConfirmation(response.status, body)
  }
  if (response.status === 404 && body.code === 'STUDENT_NOT_ENROLLED') return 'not-enrolled'
  if (response.status === 400 && body.code === 'CHECK_IN_CODE_EXPIRED') return 'expired'
  if (response.status === 400) return 'wrong-class'
  return 'unavailable'
}

// Lo leído del QR o lo escrito a mano: lo registra el servidor y después se apunta en el historial.
export async function checkInWithCode(attempt: CheckInAttempt): Promise<CheckInOutcome> {
  const code = readClassCode(attempt.code, todayClass.id)
  if (code === null) return { problem: 'wrong-class' }
  const { email, profile, isLoggingOut } = useSessionStore.getState()
  if (email === null || profile !== 'student') return { problem: 'signed-out' }
  if (isLoggingOut) return { problem: 'unavailable' }
  const generation = getSessionGeneration()
  if (attempt.submittedBy !== undefined && attempt.submittedBy !== email)
    return { problem: 'unavailable' }
  if (attempt.submission?.generation !== generation) {
    const resuming = attempt.submittedBy === email
    attempt.submittedBy = email
    attempt.submission = {
      generation,
      response: submitCheckIn(code, email, generation, attempt.attemptId, resuming)
    }
  }
  return attempt.submission.response
}

async function submitCheckIn(
  code: string,
  email: string,
  generation: number,
  attemptId: string,
  resuming: boolean
): Promise<CheckInOutcome> {
  const identity = { expected_email: email, attempt_id: attemptId }
  const isCurrentStudent = (): boolean => {
    const session = useSessionStore.getState()
    return (
      generation === getSessionGeneration() &&
      session.email === email &&
      session.profile === 'student' &&
      !session.isLoggingOut
    )
  }
  const lookup = () => requestCheckIn('/api/check-ins/receipt', identity)
  let answer: CheckInAnswer = 'no-receipt'
  if (resuming) {
    const receipt = await lookup()
    answer = receipt.answer
  }
  if (answer === 'no-receipt' && isCurrentStudent()) {
    const sent = await requestCheckIn('/api/check-ins', { ...identity, code })
    answer = sent.answer
    // El primer envío puede haberse confirmado entre la consulta y este reintento.
    if (
      resuming &&
      (sent.status === 200 || answer === 'expired' || answer === 'wrong-class') &&
      isCurrentStudent()
    ) {
      const receipt = await lookup()
      if (receipt.answer !== 'no-receipt') answer = receipt.answer
    }
  }
  if (!isCurrentStudent() || answer === 'no-receipt') return { problem: 'unavailable' }
  if (typeof answer === 'string') return { problem: answer }
  // La llegada confirmada sigue en el historial aunque el alumno haya cerrado el escáner.
  return {
    result: recordConfirmedArrival(answer.checkedInAt, answer.status, email, answer.updatedAt)
  }
}
