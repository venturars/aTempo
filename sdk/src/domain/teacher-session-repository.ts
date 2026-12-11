import type { Result } from '../shared/result'
import type { AttendanceRecord } from './attendance-record'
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

export interface TeacherSessionRepository {
  findById(sessionId: string): Promise<Result<StoredTeacherSession | null>>
  findFirstOpen(): Promise<Result<StoredTeacherSession | null>>
  save(
    session: TeacherSessionWrite,
  ): Promise<Result<StoredTeacherSession | 'stale-revision'>>
}
