import { codeForPeriod, codePeriodOf } from '../domain/check-in-code'
import type {
  StoredTeacherSession,
  TeacherSessionRepository,
} from '../domain/teacher-session-repository'
import { ok } from '../shared/result'
import { createTeacherSessions } from './teacher-sessions'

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
    findFirstOpen: jest.fn(async () => ok(opened)),
    findById: jest.fn(async () => ok(confirmed)),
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
  expect(result).toEqual(ok({ created: false, record: confirmed.records[0] }))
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
