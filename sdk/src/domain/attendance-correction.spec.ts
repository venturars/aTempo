import type { AppError } from '../shared/app-error'
import type { Result } from '../shared/result'
import {
  correctAttendance,
  validateAttendanceCorrection,
  type AttendanceCorrection,
} from './attendance-correction'
import { createPendingRecord, type AttendanceRecord } from './attendance-record'
import type { ClassSession, SessionState } from './class-session'

const correctedAt = '2026-12-10T10:45:00.000Z'

const pendingRecord: AttendanceRecord = createPendingRecord({
  studentId: 'student-1',
  name: 'Ada López',
  email: 'ada.lopez@clase.test',
})

const lateRecord: AttendanceRecord = {
  ...pendingRecord,
  status: 'late',
  checkedInAt: '2026-12-10T10:20:00.000Z',
  updatedBy: 'student-1',
  updatedAt: '2026-12-10T10:20:00.000Z',
}

function sessionIn(state: SessionState): ClassSession {
  return {
    id: 'session-1',
    courseId: 'course-1',
    courseName: 'Inglés B1',
    startsAt: '2026-12-10T10:00:00.000Z',
    endsAt: '2026-12-10T11:00:00.000Z',
    room: 'Aula 1',
    state,
    lateMinutes: 10,
  }
}

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected a value, got ${result.error.message}`)
  }
  return result.value
}

function errorOf<T>(result: Result<T>): AppError {
  if (result.ok) {
    throw new Error('expected an error, got a value')
  }
  return result.error
}

function correct(
  state: SessionState,
  record: AttendanceRecord,
  correction: AttendanceCorrection,
) {
  return correctAttendance({
    session: sessionIn(state),
    record,
    correction,
    correctedBy: 'teacher-1',
    correctedAt,
  })
}

describe('correctAttendance', () => {
  it('guarda estado, hora, autor, fecha y motivo con la sesión abierta', () => {
    const corrected = valueOf(
      correct('open', pendingRecord, {
        status: 'present',
        checkedInAt: '2026-12-10T10:05:00.000Z',
        reason: '  Llegó con retraso por el aula  ',
      }),
    )

    expect(corrected).toStrictEqual({
      ...pendingRecord,
      status: 'present',
      checkedInAt: '2026-12-10T10:05:00.000Z',
      updatedBy: 'teacher-1',
      updatedAt: correctedAt,
      reason: 'Llegó con retraso por el aula',
    })
  })

  it('corrige también con la sesión cerrada', () => {
    const corrected = valueOf(
      correct('closed', pendingRecord, {
        status: 'late',
        checkedInAt: '2026-12-10T10:30:00.000Z',
      }),
    )

    expect(corrected.status).toBe('late')
  })

  it('conserva la hora que había si la corrección a presente o tarde no trae hora', () => {
    const corrected = valueOf(
      correct('open', lateRecord, { status: 'present' }),
    )

    expect(corrected.status).toBe('present')
    expect(corrected.checkedInAt).toBe('2026-12-10T10:20:00.000Z')
  })

  it.each(['present', 'late'] as const)(
    'conserva la hora del registro si la corrección a %s no trae checkedInAt',
    (status) => {
      const corrected = valueOf(correct('open', lateRecord, { status }))

      expect(corrected.status).toBe(status)
      expect(corrected.checkedInAt).toBe('2026-12-10T10:20:00.000Z')
    },
  )

  it.each(['present', 'late'] as const)(
    'deja la hora vacía si la corrección a %s trae checkedInAt null',
    (status) => {
      const corrected = valueOf(
        correct('open', lateRecord, { status, checkedInAt: null }),
      )

      expect(corrected.status).toBe(status)
      expect(corrected.checkedInAt).toBeNull()
    },
  )

  it('corrige a ausente sin hora y deja la hora vacía', () => {
    const corrected = valueOf(correct('open', lateRecord, { status: 'absent' }))

    expect(corrected.status).toBe('absent')
    expect(corrected.checkedInAt).toBeNull()
  })

  it('devuelve ABSENT_WITH_CHECK_IN_TIME si un ausente trae checkedInAt null', () => {
    const error = errorOf(
      correct('open', lateRecord, { status: 'absent', checkedInAt: null }),
    )

    expect(error.code).toBe('VALIDATION')
    expect(error.reason).toBe('ABSENT_WITH_CHECK_IN_TIME')
  })

  it('guarda el motivo como null si viene vacío, solo con espacios o ausente', () => {
    const empty = valueOf(
      correct('open', pendingRecord, { status: 'present', reason: '' }),
    )
    const blank = valueOf(
      correct('open', pendingRecord, { status: 'present', reason: '   ' }),
    )
    const missing = valueOf(
      correct('open', pendingRecord, { status: 'present' }),
    )

    expect(empty.reason).toBeNull()
    expect(blank.reason).toBeNull()
    expect(missing.reason).toBeNull()
  })

  it('corrige el registro de un alumno que aún no tenía registro', () => {
    const corrected = valueOf(
      correct('open', pendingRecord, {
        status: 'present',
        checkedInAt: '2026-12-10T10:05:00.000Z',
      }),
    )

    expect(corrected.studentId).toBe('student-1')
    expect(corrected.updatedBy).toBe('teacher-1')
  })

  it.each(['scheduled', 'cancelled'] as const)(
    'devuelve SESSION_NOT_EDITABLE si la sesión está %s',
    (state) => {
      const error = errorOf(
        correct(state, pendingRecord, { status: 'present' }),
      )

      expect(error.code).toBe('CONFLICT')
      expect(error.reason).toBe('SESSION_NOT_EDITABLE')
    },
  )

  it('devuelve ABSENT_WITH_CHECK_IN_TIME si un ausente trae hora, antes de mirar la sesión', () => {
    const error = errorOf(
      correct('scheduled', pendingRecord, {
        status: 'absent',
        checkedInAt: '2026-12-10T10:05:00.000Z',
      }),
    )

    expect(error.code).toBe('VALIDATION')
    expect(error.reason).toBe('ABSENT_WITH_CHECK_IN_TIME')
  })
})

describe('validateAttendanceCorrection', () => {
  it('acepta un ausente sin hora', () => {
    expect(validateAttendanceCorrection({ status: 'absent' }).ok).toBe(true)
  })

  it('rechaza un ausente con hora', () => {
    const error = errorOf(
      validateAttendanceCorrection({
        status: 'absent',
        checkedInAt: '2026-12-10T10:05:00.000Z',
      }),
    )

    expect(error.reason).toBe('ABSENT_WITH_CHECK_IN_TIME')
  })

  it('rechaza un ausente con checkedInAt null', () => {
    const error = errorOf(
      validateAttendanceCorrection({ status: 'absent', checkedInAt: null }),
    )

    expect(error.reason).toBe('ABSENT_WITH_CHECK_IN_TIME')
  })
})
