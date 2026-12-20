import { getApiClient } from '../api/client'
import type { AttendanceRecord, RequestOptions, Session } from '../api/contract'
import { buildCourseStats, type CourseStats } from './courseStats'

const MAX_PARALLEL_REQUESTS = 4

export function listTeacherSessions(options?: RequestOptions): Promise<Session[]> {
  return getApiClient().listSessions(undefined, options)
}

// Pide la asistencia de cada sesión, con un máximo de peticiones a la vez.
// El primer fallo cancela las demás y hace fallar la carga.
async function listAttendancesBySession(
  sessions: Session[],
  callerSignal?: AbortSignal
): Promise<Record<string, AttendanceRecord[]>> {
  const controller = new AbortController()
  const cancel = (): void => controller.abort()
  callerSignal?.addEventListener('abort', cancel)
  if (callerSignal?.aborted) cancel()

  const client = getApiClient()
  const attendances: Record<string, AttendanceRecord[]> = {}
  const pending = [...sessions]
  async function loadNext(): Promise<void> {
    let session = pending.shift()
    while (session !== undefined) {
      attendances[session.id] = await client.listAttendances(session.id, {
        signal: controller.signal
      })
      session = pending.shift()
    }
  }

  try {
    await Promise.all(Array.from({ length: MAX_PARALLEL_REQUESTS }, loadNext))
    return attendances
  } catch (error) {
    pending.length = 0
    cancel()
    throw error
  } finally {
    callerSignal?.removeEventListener('abort', cancel)
  }
}

export async function getCourseStats(
  courseId: string,
  sessions: Session[],
  options: RequestOptions = {}
): Promise<CourseStats> {
  const courseSessions = sessions.filter((session) => session.courseId === courseId)
  const students = await getApiClient().listCourseStudents(courseId, options)
  const attendances = await listAttendancesBySession(
    courseSessions.filter(({ state }) => state === 'open' || state === 'closed'),
    options.signal
  )
  return buildCourseStats(courseSessions, students, attendances)
}
