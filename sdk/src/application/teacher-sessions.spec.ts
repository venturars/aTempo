import { codeForPeriod, codePeriodOf } from '../domain/check-in-code'
import type {
  StoredStudentAttendance,
  StoredTeacherSession,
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
    listSessionStates: async () => ok([]),
    findFirstOpen: async () => ok(null),
    listAttendancesForStudent: async ({ studentId }) =>
      history.get(studentId) ?? ok([]),
    findCheckInReceipt: async () => ok(null),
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
const now = Date.parse('2026-11-25T09:04:00Z')
const student = {
  studentId: 'student-a',
  name: 'Alumna A',
  email: 'a@clase.test',
}
const opened: StoredTeacherSession = {
  revision: 1,
  openedAt: now,
  session: {
    id: 'class-a',
    courseId: 'course-a',
    courseName: 'Curso A',
    room: 'Aula 1',
    startsAt: '2026-11-25T09:00:00Z',
    endsAt: '2026-11-25T10:00:00Z',
    state: 'open',
    lateMinutes: 10,
  },
  records: [],
}

it('rechecks enrollment after a stale write before retrying check-in', async () => {
  const authorizeSession = jest
    .fn()
    .mockResolvedValueOnce(ok(true))
    .mockResolvedValueOnce(ok(false))
  const repository: TeacherSessionRepository = {
    findFirstOpen: jest.fn(async () => ok(opened)),
    findById: jest.fn(async () => ok(opened)),
    listSessionStates: async () => ok([]),
    listAttendancesForStudent: async () => ok([]),
    findCheckInReceipt: async () => ok(null),
    save: jest.fn(async () => ok('stale-revision' as const)),
  }
  const result = await createTeacherSessions(repository).checkIn({
    sessionId: opened.session.id,
    courseId: opened.session.courseId,
    authorizeSession,
    students: [student],
    email: student.email,
    code: codeForPeriod(codePeriodOf(now)),
    now,
  })
  expect(result).toMatchObject({
    ok: false,
    error: { reason: 'STUDENT_NOT_ENROLLED' },
  })
  expect(authorizeSession).toHaveBeenCalledTimes(2)
  expect(repository.save).toHaveBeenCalledTimes(1)
})

it('does not attach a second attempt after a concurrent arrival wins the revision', async () => {
  const checkedInAt = new Date(now).toISOString()
  const confirmed = {
    ...opened,
    revision: 2,
    records: [
      {
        studentId: student.studentId,
        name: student.name,
        status: 'present' as const,
        checkedInAt,
        updatedAt: checkedInAt,
        updatedBy: student.studentId,
        reason: null,
      },
    ],
  }
  const repository: TeacherSessionRepository = {
    listSessionStates: async () => ok([]),
    findFirstOpen: jest.fn(async () => ok(opened)),
    findById: jest.fn(async () => ok(confirmed)),
    listAttendancesForStudent: async () => ok([]),
    findCheckInReceipt: jest.fn(async () => ok(null)),
    save: jest.fn(async () => ok('stale-revision' as const)),
  }
  const api = createTeacherSessions(repository)
  const attemptId = 'losing-attempt'
  const students = [student]
  const result = await api.checkIn({
    attemptId,
    students,
    email: student.email,
    code: codeForPeriod(codePeriodOf(now)),
    now,
  })
  expect(result).toEqual(
    ok({
      created: false,
      record: confirmed.records[0],
      sessionId: opened.session.id,
      sessionDate: '2026-11-25',
    }),
  )
  expect(repository.save).toHaveBeenCalledTimes(1)
  expect(repository.save).toHaveBeenCalledWith(
    expect.objectContaining({
      revision: 1,
      receipt: {
        studentId: student.studentId,
        attemptId,
        status: 'present',
        checkedInAt,
        updatedAt: checkedInAt,
      },
    }),
  )
  const receipt = await api.getCheckInReceipt({
    students,
    email: student.email,
    attemptId,
    sessionId: opened.session.id,
  })
  expect(receipt).toEqual(ok(null))
  expect(repository.findCheckInReceipt).toHaveBeenCalledWith({
    studentId: student.studentId,
    attemptId,
    sessionId: opened.session.id,
  })
  await api.getCheckInReceipt({
    students,
    email: 'outsider@clase.test',
    attemptId,
  })
  expect(repository.findCheckInReceipt).toHaveBeenCalledTimes(1)
})
