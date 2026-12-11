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
  const body = (await response.json().catch(() => null)) as {
    code?: unknown
    status?: unknown
    checkedInAt?: unknown
    updatedAt?: unknown
  } | null
  if (response.ok) {
    // 200 con la marca que puso el profesor (por ejemplo, ausente): no hay llegada que apuntar.
    if (typeof body?.checkedInAt !== 'string') return 'already-marked'
    const checkedInAt = new Date(body.checkedInAt)
    if (Number.isNaN(checkedInAt.getTime())) return 'unavailable'
    const updatedAt = typeof body.updatedAt === 'string' ? Date.parse(body.updatedAt) : NaN
    return {
      checkedInAt,
      status: body.status === 'late' ? 'late' : 'present',
      updatedAt: Number.isNaN(updatedAt) ? null : updatedAt
    }
  }
  if (response.status === 404 && body?.code === 'STUDENT_NOT_ENROLLED') return 'not-enrolled'
  if (response.status === 400 && body?.code === 'CHECK_IN_CODE_EXPIRED') return 'expired'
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
