import { getSessionGeneration, useSessionStore } from '../../session/sessionStore'
import { readClassCode } from '../classCode'
import { todayClass } from '../studentExample'
import { recordConfirmedArrival, type CheckInResult } from '../studentAccounts'
import type { CheckInAttempt } from './pendingCheckIn'

// Por qué no se ha podido registrar la llegada.
export type CheckInProblem =
  | 'wrong-class'
  | 'expired'
  | 'not-enrolled'
  | 'already-marked'
  | 'unavailable'
  | 'signed-out'

export type CheckInOutcome = { result: CheckInResult } | { problem: CheckInProblem }

type ConfirmedCheckIn = {
  checkedInAt: Date
  status: 'present' | 'late'
  updatedAt: number | null
}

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
async function sendCheckIn(code: string, email: string): Promise<ConfirmedCheckIn | CheckInProblem> {
  let response: Response
  try {
    response = await fetch('/api/check-ins', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, expected_email: email })
    })
  } catch {
    return 'unavailable'
  }
  if (response.status === 401) return 'signed-out'
  const json: unknown = await response.json().catch(() => null)
  const body = isJsonObject(json) ? json : {}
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
  if (attempt.submission && attempt.submission.email !== email) return { problem: 'unavailable' }
  if (attempt.submission?.generation !== generation) {
    attempt.submission = { email, generation, response: submitCheckIn(code, email, generation) }
  }
  return attempt.submission.response
}

async function submitCheckIn(
  code: string,
  email: string,
  generation: number
): Promise<CheckInOutcome> {
  const sent = await sendCheckIn(code, email)
  if (generation !== getSessionGeneration() || useSessionStore.getState().isLoggingOut) {
    return { problem: 'unavailable' }
  }
  if (typeof sent === 'string') return { problem: sent }
  // La llegada confirmada sigue en el historial aunque el alumno haya cerrado el escáner.
  return { result: recordConfirmedArrival(sent.checkedInAt, sent.status, email, sent.updatedAt) }
}
