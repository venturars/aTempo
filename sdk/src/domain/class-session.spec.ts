import type { AppError } from '../shared/app-error'
import type { Result } from '../shared/result'
import {
  closeSession,
  openSession,
  type ClassSession,
  type SessionState,
} from './class-session'
import type { AttendanceRecord, ClassStudent } from './attendance-record'
import { createPendingRecord } from './attendance-record'

const students: ClassStudent[] = [
  { studentId: 'student-1', name: 'Ada López', email: 'ada.lopez@clase.test' },
  { studentId: 'student-2', name: 'Bruno Ruiz', email: 'bruno@clase.test' },
]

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

describe('openSession', () => {
  it('abre una sesión programada de hoy con todos los alumnos pendientes', () => {
    const opened = valueOf(
      openSession({
        session: sessionIn('scheduled'),
        today: '2026-12-10',
        students,
      }),
    )

    expect(opened.session.state).toBe('open')
    expect(opened.records).toHaveLength(2)
    expect(opened.records).toStrictEqual([
      {
        studentId: 'student-1',
        name: 'Ada López',
        status: 'pending',
        checkedInAt: null,
        updatedBy: null,
        updatedAt: null,
        reason: null,
      },
      {
        studentId: 'student-2',
        name: 'Bruno Ruiz',
        status: 'pending',
        checkedInAt: null,
        updatedBy: null,
        updatedAt: null,
        reason: null,
      },
    ])
  })

  it.each(['open', 'closed', 'cancelled'] as const)(
    'devuelve SESSION_NOT_SCHEDULED si la sesión está %s',
    (state) => {
      const error = errorOf(
        openSession({
          session: sessionIn(state),
          today: '2026-12-10',
          students,
        }),
      )

      expect(error.code).toBe('CONFLICT')
      expect(error.reason).toBe('SESSION_NOT_SCHEDULED')
    },
  )

  it('devuelve SESSION_NOT_TODAY si la sesión es de otro día', () => {
    const error = errorOf(
      openSession({
        session: sessionIn('scheduled'),
        today: '2026-12-11',
        students,
      }),
    )

    expect(error.code).toBe('CONFLICT')
    expect(error.reason).toBe('SESSION_NOT_TODAY')
  })

  it('no cambia la sesión ni la lista de alumnos que recibe', () => {
    const session = sessionIn('scheduled')
    const list = [...students]

    openSession({ session, today: '2026-12-10', students: list })

    expect(session.state).toBe('scheduled')
    expect(list).toStrictEqual(students)
  })
})

describe('closeSession', () => {
  const records: AttendanceRecord[] = [
    createPendingRecord(students[0]!),
    {
      ...createPendingRecord(students[1]!),
      status: 'present',
      checkedInAt: '2026-12-10T10:02:00.000Z',
      updatedBy: 'student-2',
      updatedAt: '2026-12-10T10:02:00.000Z',
    },
    {
      ...createPendingRecord({
        studentId: 'student-3',
        name: 'Carmen Sol',
        email: 'carmen@clase.test',
      }),
      status: 'late',
      checkedInAt: '2026-12-10T10:20:00.000Z',
      updatedBy: 'student-3',
      updatedAt: '2026-12-10T10:20:00.000Z',
    },
  ]

  it('cierra la sesión y pasa los pendientes a ausentes con la fecha de cierre', () => {
    const closedAt = '2026-12-10T11:00:00.000Z'
    const closed = valueOf(
      closeSession({ session: sessionIn('open'), records, closedAt }),
    )

    expect(closed.session.state).toBe('closed')
    expect(closed.records[0]).toStrictEqual({
      ...records[0],
      status: 'absent',
      updatedAt: closedAt,
    })
  })

  it('no cambia los registros que no están pendientes', () => {
    const closed = valueOf(
      closeSession({
        session: sessionIn('open'),
        records,
        closedAt: '2026-12-10T11:00:00.000Z',
      }),
    )

    expect(closed.records[1]).toBe(records[1])
    expect(closed.records[2]).toBe(records[2])
  })

  it.each(['scheduled', 'closed', 'cancelled'] as const)(
    'devuelve SESSION_NOT_OPEN si la sesión está %s',
    (state) => {
      const error = errorOf(
        closeSession({
          session: sessionIn(state),
          records,
          closedAt: '2026-12-10T11:00:00.000Z',
        }),
      )

      expect(error.code).toBe('CONFLICT')
      expect(error.reason).toBe('SESSION_NOT_OPEN')
    },
  )
})
