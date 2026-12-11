import { err, ok, Result } from '../shared/result'
import { attendanceError } from './attendance-errors'
import {
  createPendingRecord,
  type AttendanceRecord,
  type ClassStudent,
} from './attendance-record'

export type SessionState = 'scheduled' | 'open' | 'closed' | 'cancelled'

export type ClassSession = {
  readonly id: string
  readonly courseId: string
  readonly courseName: string
  readonly startsAt: string
  readonly endsAt: string
  readonly room: string
  readonly state: SessionState
  readonly lateMinutes: number
}

export type SessionWithRecords = {
  readonly session: ClassSession
  readonly records: AttendanceRecord[]
}

export type OpenSessionInput = {
  readonly session: ClassSession
  /** Día de hoy, `AAAA-MM-DD`. */
  readonly today: string
  readonly students: readonly ClassStudent[]
}

export type CloseSessionInput = {
  readonly session: ClassSession
  readonly records: readonly AttendanceRecord[]
  readonly closedAt: string
}

// El día de la sesión son los diez primeros caracteres de su inicio (`AAAA-MM-DD`).
function dayOfSession(session: ClassSession): string {
  return session.startsAt.slice(0, 10)
}

export function openSession(
  input: OpenSessionInput,
): Result<SessionWithRecords> {
  if (input.session.state !== 'scheduled') {
    return err(attendanceError('SESSION_NOT_SCHEDULED'))
  }
  if (dayOfSession(input.session) !== input.today) {
    return err(attendanceError('SESSION_NOT_TODAY'))
  }
  return ok({
    session: { ...input.session, state: 'open' },
    records: input.students.map(createPendingRecord),
  })
}

function markAbsentIfPending(
  record: AttendanceRecord,
  closedAt: string,
): AttendanceRecord {
  if (record.status !== 'pending') {
    return record
  }
  return { ...record, status: 'absent', updatedAt: closedAt }
}

export function closeSession(
  input: CloseSessionInput,
): Result<SessionWithRecords> {
  if (input.session.state !== 'open') {
    return err(attendanceError('SESSION_NOT_OPEN'))
  }
  return ok({
    session: { ...input.session, state: 'closed' },
    records: input.records.map((record) =>
      markAbsentIfPending(record, input.closedAt),
    ),
  })
}
