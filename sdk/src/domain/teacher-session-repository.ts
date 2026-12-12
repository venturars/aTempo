import type { Result } from '../shared/result'
import type { AttendanceRecord } from './attendance-record'
import type { CheckInReceipt } from './arrival'
import type { ClassSession } from './class-session'

export type TeacherSessionSnapshot = {
  readonly session: ClassSession
  readonly openedAt: number | null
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

export type TeacherSessionWrite = TeacherSessionSnapshot & {
  readonly revision: number | null
  readonly receipt?: CheckInReceipt & {
    readonly attemptId: string
    readonly studentId: string
  }
}

export interface TeacherSessionRepository {
  findById(sessionId: string): Promise<Result<StoredTeacherSession | null>>
  findFirstOpen(): Promise<Result<StoredTeacherSession | null>>
  findCheckInReceipt(
    lookup: CheckInReceiptLookup,
  ): Promise<Result<CheckInReceipt | null>>
  save(
    session: TeacherSessionWrite,
  ): Promise<Result<StoredTeacherSession | 'stale-revision'>>
}
