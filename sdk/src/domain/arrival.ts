import { err, ok, Result } from '../shared/result'
import { attendanceError } from './attendance-errors'
import {
  createPendingRecord,
  type AttendanceRecord,
  type ClassStudent,
} from './attendance-record'
import type { ClassSession } from './class-session'

export type RegisterArrivalInput = {
  readonly session: ClassSession
  readonly students: readonly ClassStudent[]
  readonly email: string
  readonly existing: AttendanceRecord | undefined
  readonly now: number
}

export type CheckInReceipt = {
  readonly status: 'present' | 'late'
  readonly checkedInAt: string
  readonly updatedAt: string
}

export type Arrival =
  | { readonly created: false; readonly record: AttendanceRecord }
  | {
      readonly created: true
      readonly record: AttendanceRecord & CheckInReceipt
    }

export function findStudentByEmail(
  students: readonly ClassStudent[],
  email: string,
): ClassStudent | undefined {
  const comparableEmail = email.trim().toLowerCase()
  return students.find((student) => student.email === comparableEmail)
}

// Presente hasta el inicio programado más lateMinutes, ese instante incluido; después, tarde.
function isOnTime(session: ClassSession, now: number): boolean {
  const limit = Date.parse(session.startsAt) + session.lateMinutes * 60_000
  return now <= limit
}

export function registerArrival(input: RegisterArrivalInput): Result<Arrival> {
  const student = findStudentByEmail(input.students, input.email)
  if (student === undefined) {
    return err(attendanceError('STUDENT_NOT_ENROLLED'))
  }
  if (input.existing !== undefined && input.existing.status !== 'pending') {
    return ok({ record: input.existing, created: false })
  }
  const checkedInAt = new Date(input.now).toISOString()
  return ok({
    record: {
      ...createPendingRecord(student),
      status: isOnTime(input.session, input.now) ? 'present' : 'late',
      checkedInAt,
      // El autor es el propio alumno: así el panel sabe que la llegada es suya.
      updatedBy: student.studentId,
      updatedAt: checkedInAt,
    },
    created: true,
  })
}
