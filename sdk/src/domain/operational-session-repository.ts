import type { Result } from '../shared/result'

export type OperationalSessionStatus = 'open' | 'closing' | 'closed'

export type OperationalAttendanceStatus =
  'present' | 'present_late' | 'absent' | 'notified_absence'

export type OperationalSession = {
  readonly id: string
  readonly courseId: string
  readonly startsAt: string
  readonly status: OperationalSessionStatus
  readonly expectedCount: number | null
}

export type OperationalAttendance = {
  readonly studentId: string
  readonly status: OperationalAttendanceStatus
}

export type OperationalSessionWithAttendances = {
  readonly session: OperationalSession
  readonly attendances: readonly OperationalAttendance[]
}

export type OperationalSessionRepository = {
  listSessionsByCourse(courseId: string): Promise<Result<OperationalSession[]>>
  findSessionWithAttendances(
    sessionId: string,
  ): Promise<Result<OperationalSessionWithAttendances | null>>
}
