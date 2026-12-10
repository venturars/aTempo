import { err, ok, Result } from '../shared/result'
import { attendanceError } from './attendance-errors'
import type { AttendanceRecord } from './attendance-record'
import type { ClassSession } from './class-session'

export type CorrectedStatus = 'present' | 'late' | 'absent'

export type AttendanceCorrection = {
  readonly status: CorrectedStatus
  // Sin valor conserva la hora del registro; null la deja vacía.
  readonly checkedInAt?: string | null
  readonly reason?: string
}

export type CorrectAttendanceInput = {
  readonly session: ClassSession
  readonly record: AttendanceRecord
  readonly correction: AttendanceCorrection
  readonly correctedBy: string
  readonly correctedAt: string
}

export function validateAttendanceCorrection(
  correction: AttendanceCorrection,
): Result<void> {
  if (correction.status === 'absent' && correction.checkedInAt !== undefined) {
    return err(attendanceError('ABSENT_WITH_CHECK_IN_TIME'))
  }
  return ok(undefined)
}

function isEditable(session: ClassSession): boolean {
  return session.state === 'open' || session.state === 'closed'
}

// Un ausente no tiene hora. Presente o tarde sin checkedInAt conservan la que
// había; con checkedInAt null la dejan vacía.
function correctedCheckInTime(
  record: AttendanceRecord,
  correction: AttendanceCorrection,
): string | null {
  if (correction.status === 'absent') {
    return null
  }
  if (correction.checkedInAt === undefined) {
    return record.checkedInAt
  }
  return correction.checkedInAt
}

// El motivo es opcional: se guarda recortado, y vacío o ausente queda en null.
function correctionReason(correction: AttendanceCorrection): string | null {
  const reason = correction.reason?.trim() ?? ''
  return reason === '' ? null : reason
}

export function correctAttendance(
  input: CorrectAttendanceInput,
): Result<AttendanceRecord> {
  const validation = validateAttendanceCorrection(input.correction)
  if (!validation.ok) {
    return err(validation.error)
  }
  if (!isEditable(input.session)) {
    return err(attendanceError('SESSION_NOT_EDITABLE'))
  }
  return ok({
    ...input.record,
    status: input.correction.status,
    checkedInAt: correctedCheckInTime(input.record, input.correction),
    updatedBy: input.correctedBy,
    updatedAt: input.correctedAt,
    reason: correctionReason(input.correction),
  })
}
