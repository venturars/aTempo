import type { Result } from '../shared/result'
import type { AttendanceRecord, AttendanceStatus } from './attendance-record'
import type { ClassSession } from './class-session'

export type TeacherSessionSnapshot = {
  readonly session: ClassSession
  readonly openedAt: number | null
  readonly records: readonly AttendanceRecord[]
}

export type StoredTeacherSession = TeacherSessionSnapshot & {
  readonly revision: number
}

export type TeacherSessionWrite = TeacherSessionSnapshot & {
  readonly revision: number | null
}

export type StoredStudentAttendance = {
  readonly sessionId: string
  readonly startsAt: string
  readonly checkedInAt: string | null
  readonly status: AttendanceStatus
}

export interface TeacherSessionRepository {
  findById(sessionId: string): Promise<Result<StoredTeacherSession | null>>
  findFirstOpen(): Promise<Result<StoredTeacherSession | null>>
  listAttendancesForStudent(input: {
    readonly studentId: string
  }): Promise<Result<readonly StoredStudentAttendance[]>>
  save(
    session: TeacherSessionWrite,
  ): Promise<Result<StoredTeacherSession | 'stale-revision'>>
}
