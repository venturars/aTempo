import type {
  StoredStudentAttendance,
  TeacherSessionRepository,
} from '../domain/teacher-session-repository'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'
import { createTeacherSessions } from './teacher-sessions'

const students = [
  { studentId: 'ada', email: 'ada@atempo.test', name: 'Ada' },
  { studentId: 'victor', email: 'victor@atempo.test', name: 'Víctor' },
]

function makeTeacherSessions(
  history: ReadonlyMap<string, Result<readonly StoredStudentAttendance[]>>,
) {
  const repository: TeacherSessionRepository = {
    findById: async () => ok(null),
    findFirstOpen: async () => ok(null),
    listAttendancesForStudent: async ({ studentId }) =>
      history.get(studentId) ?? ok([]),
    save: async () => ok('stale-revision'),
  }
  return createTeacherSessions(repository)
}

describe('listStudentAttendances', () => {
  it('orders the enrolled student’s final marks by instant and preserves the class date', async () => {
    const sameDayStart = '2026-12-11T09:00:00+02:00'
    const originalTime = '2026-12-12T00:02:00+01:00'
    const adaHistory: StoredStudentAttendance[] = [
      {
        sessionId: 'first-day',
        startsAt: '2026-12-10T09:00:00Z',
        checkedInAt: null,
        status: 'absent',
      },
      {
        sessionId: 'morning-b',
        startsAt: sameDayStart,
        checkedInAt: null,
        status: 'late',
      },
      {
        sessionId: 'evening',
        startsAt: '2026-12-11T23:59:00+01:00',
        checkedInAt: originalTime,
        status: 'present',
      },
      {
        sessionId: 'pending',
        startsAt: '2026-12-12T09:00:00Z',
        checkedInAt: null,
        status: 'pending',
      },
      {
        sessionId: 'morning-a',
        startsAt: '2026-12-11T07:00:00Z',
        checkedInAt: null,
        status: 'absent',
      },
      {
        sessionId: 'different-offset',
        startsAt: '2026-12-11T06:30:00-03:00',
        checkedInAt: null,
        status: 'late',
      },
    ]
    const teacherSessions = makeTeacherSessions(
      new Map([['ada', ok(adaHistory)]]),
    )

    await expect(
      teacherSessions.listStudentAttendances({
        email: ' ADA@atempo.test ',
        students,
      }),
    ).resolves.toEqual(
      ok([
        {
          sessionId: 'evening',
          date: '2026-12-11',
          checkedInAt: originalTime,
          status: 'present',
        },
        {
          sessionId: 'different-offset',
          date: '2026-12-11',
          checkedInAt: null,
          status: 'late',
        },
        {
          sessionId: 'morning-a',
          date: '2026-12-11',
          checkedInAt: null,
          status: 'absent',
        },
        {
          sessionId: 'morning-b',
          date: '2026-12-11',
          checkedInAt: null,
          status: 'late',
        },
        {
          sessionId: 'first-day',
          date: '2026-12-10',
          checkedInAt: null,
          status: 'absent',
        },
      ]),
    )
    await expect(
      teacherSessions.listStudentAttendances({
        email: students[1].email,
        students,
      }),
    ).resolves.toEqual(ok([]))
    await expect(
      teacherSessions.listStudentAttendances({
        email: 'other@atempo.test',
        students,
      }),
    ).resolves.toMatchObject({
      ok: false,
      error: { reason: 'STUDENT_NOT_ENROLLED' },
    })
  })

  it('returns a persistence failure to the caller', async () => {
    const unavailable = err<readonly StoredStudentAttendance[]>(
      new AppError('PERSISTENCE', 'SQLite not available'),
    )
    const teacherSessions = makeTeacherSessions(new Map([['ada', unavailable]]))

    await expect(
      teacherSessions.listStudentAttendances({
        email: students[0].email,
        students,
      }),
    ).resolves.toEqual(unavailable)
  })
})
