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

// POST /check-ins (contrato v1): el servidor comprueba el código, la sesión abierta y la
// matrícula, y decide si es presente o tarde. La cookie de la sesión web identifica al alumno.
async function requestCheckIn(
  path: string,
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
  return { status: response.status, answer: await readCheckInAnswer(response) }
}

async function readCheckInAnswer(response: Response): Promise<CheckInAnswer> {
  if (response.status === 401) return 'signed-out'
  const result = (await response.json().catch(() => null)) as {
    code?: unknown
    status?: unknown
    checkedInAt?: unknown
    updatedAt?: unknown
  } | null
  if (response.ok) {
    // 200 con la marca que puso el profesor (por ejemplo, ausente): no hay llegada que apuntar.
    if (typeof result?.checkedInAt !== 'string') return 'already-marked'
    const checkedInAt = new Date(result.checkedInAt)
    if (Number.isNaN(checkedInAt.getTime())) return 'unavailable'
    const updatedAt = typeof result.updatedAt === 'string' ? Date.parse(result.updatedAt) : NaN
    return {
      checkedInAt,
      status: result.status === 'late' ? 'late' : 'present',
      updatedAt: Number.isNaN(updatedAt) ? null : updatedAt
    }
  }
  if (response.status === 404 && result?.code === 'CHECK_IN_RECEIPT_NOT_FOUND') return 'no-receipt'
  if (response.status === 404 && result?.code === 'STUDENT_NOT_ENROLLED') return 'not-enrolled'
  if (response.status === 400 && result?.code === 'CHECK_IN_CODE_EXPIRED') return 'expired'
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
