import type { Result } from '../shared/result'
import type { CheckInReceipt } from './arrival'
import type { AttendanceRecord, AttendanceStatus } from './attendance-record'
import type { ClassSession, SessionState } from './class-session'

export type TeacherSessionSnapshot = {
  readonly session: ClassSession
  readonly openedAt: number | null
  readonly closedAt?: number | null
  readonly records: readonly AttendanceRecord[]
}

export type StoredTeacherSession = TeacherSessionSnapshot & {
  readonly revision: number
}

export type CheckInReceiptLookup = {
  readonly attemptId: string
  readonly studentId: string
  readonly sessionId?: string
}

export type StoredCheckInReceipt = CheckInReceipt & {
  readonly sessionId: string
  readonly startsAt: string
}

export type TeacherSessionWrite = TeacherSessionSnapshot & {
  readonly revision: number | null
  readonly generation?: number
  readonly expectedStates?: readonly TeacherSessionState[]
  readonly receipt?: CheckInReceipt & {
    readonly attemptId: string
    readonly studentId: string
  }
}

export type StoredStudentAttendance = {
  readonly sessionId: string
  readonly startsAt: string
  readonly checkedInAt: string | null
  readonly status: AttendanceStatus
}

export type TeacherSessionState = {
  readonly sessionId: string
  readonly state: SessionState
  readonly openedAt: number | null
  readonly closedAt?: number | null
}

export interface TeacherSessionRepository {
  cancelOpening?(
    sessionId: string,
    generation: number,
  ): Promise<Result<boolean>>
  findById(sessionId: string): Promise<Result<StoredTeacherSession | null>>
  listSessionStates(
    openOnly?: boolean,
  ): Promise<Result<readonly TeacherSessionState[]>>
  findFirstOpen(courseId?: string): Promise<Result<StoredTeacherSession | null>>
  listAttendancesForStudent(input: {
    readonly studentId: string
  }): Promise<Result<readonly StoredStudentAttendance[]>>
  findCheckInReceipt(
    lookup: CheckInReceiptLookup,
  ): Promise<Result<StoredCheckInReceipt | null>>
  save(
    session: TeacherSessionWrite,
  ): Promise<Result<StoredTeacherSession | 'stale-revision'>>
}
