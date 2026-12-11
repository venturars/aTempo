import { useSessionStore } from '../../session/sessionStore'
import { clockTime, isAttendanceTimestamp } from '../attendanceStatus'
import { readClassCode } from '../classCode'
import { useStudentAttendancesStore } from '../history/studentAttendancesStore'
import { todayClass } from '../studentExample'
import type { StudentMessage } from '../studentMessage'

// Por qué no se ha podido registrar la llegada.
export type CheckInProblem =
  'wrong-class' | 'expired' | 'not-enrolled' | 'already-marked' | 'unavailable' | 'signed-out'

export type CheckInResult =
  { registered: true; arrival: string } | { registered: false; message: StudentMessage }

export type CheckInOutcome =
  { result: CheckInResult } | { problem: CheckInProblem } | { discarded: true }

// POST /check-ins (contrato v1): el servidor comprueba el código, la sesión abierta y la
// matrícula, y decide si es presente o tarde. La cookie de la sesión web identifica al alumno.
async function sendCheckIn(
  code: string
): Promise<{ created: boolean; checkedInAt: unknown } | CheckInProblem> {
  let response: Response
  try {
    response = await fetch('/api/check-ins', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code })
    })
  } catch {
    return 'unavailable'
  }
  if (response.status === 401) return 'signed-out'
  const body = (await response.json().catch(() => null)) as {
    code?: unknown
    checkedInAt?: unknown
  } | null
  if (response.status === 200 || response.status === 201) {
    return {
      created: response.status === 201,
      checkedInAt: body?.checkedInAt
    }
  }
  if (response.status === 404 && body?.code === 'STUDENT_NOT_ENROLLED') return 'not-enrolled'
  if (response.status === 400 && body?.code === 'CHECK_IN_CODE_EXPIRED') return 'expired'
  if (response.status === 400) return 'wrong-class'
  return 'unavailable'
}

export async function checkInWithCode(payload: string): Promise<CheckInOutcome> {
  const code = readClassCode(payload, todayClass.id)
  if (code === null) return { problem: 'wrong-class' }
  const { profile, sessionVersion, isLoggingOut } = useSessionStore.getState()
  if (isLoggingOut) return { discarded: true }
  if (profile !== 'student') return { problem: 'signed-out' }

  const sent = await sendCheckIn(code)
  const currentSession = useSessionStore.getState()
  if (currentSession.sessionVersion !== sessionVersion || currentSession.isLoggingOut) {
    return { discarded: true }
  }
  if (sent === 'signed-out') currentSession.clearSession()
  if (typeof sent === 'string') return { problem: sent }

  const arrival = isAttendanceTimestamp(sent.checkedInAt) ? clockTime(sent.checkedInAt) : null
  useStudentAttendancesStore.getState().refreshAfterCheckIn()
  if (arrival === null) {
    return {
      problem: !sent.created && sent.checkedInAt === null ? 'already-marked' : 'unavailable'
    }
  }
  if (sent.created) return { result: { registered: true, arrival } }
  return {
    result: {
      registered: false,
      message: { key: 'checkIn.errors.alreadyInsideSince', time: arrival }
    }
  }
}
