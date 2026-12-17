import type { Sdk } from 'atempo-sdk'
import { AttendanceService } from '../src/attendance/attendance.service'

const student = {
  studentId: 'student',
  email: 'student@example.test',
  name: 'Student',
}
const candidate = {
  session: { id: 'session', courseId: 'course' },
  course: {
    id: 'course',
    courseName: 'Course',
    startsAt: '09:00',
    endsAt: '10:00',
    teacherEmail: 'teacher@example.test',
  },
  student,
}

it('passes the selected session and manual method to planned attendance', async () => {
  const checkIn = jest.fn().mockResolvedValue({ ok: true, value: {} })
  const sdk = {
    usesPersistentDirectory: true,
    plannedAttendance: { checkIn },
  } as unknown as Sdk
  const service = new AttendanceService(sdk)
  await service.checkIn(student.email, '123456', undefined, 'session', 'manual')
  expect(checkIn).toHaveBeenCalledWith({
    actorEmail: student.email,
    code: '123456',
    attemptId: undefined,
    sessionId: 'session',
    method: 'manual',
  })
})

it('rejects notices when no unique enrolled course exists', async () => {
  const listStudentPlannedSessions = jest
    .fn()
    .mockResolvedValue({ ok: true, value: [] })
  const submitNotice = jest.fn().mockResolvedValue({ ok: true, value: {} })
  const sdk = {
    usesPersistentDirectory: true,
    listStudentPlannedSessions,
    submitNotice,
  } as unknown as Sdk
  const service = new AttendanceService(sdk)
  const submission = {
    id: 'notice',
    kind: 'absence' as const,
    date: '2026-12-16',
  }
  await expect(
    service.submitNotice(student.email, submission),
  ).rejects.toBeDefined()
  expect(submitNotice).not.toHaveBeenCalled()
  listStudentPlannedSessions.mockResolvedValue({ ok: true, value: [candidate] })
  await service.submitNotice(student.email, submission)
  expect(submitNotice).toHaveBeenCalledWith(
    expect.objectContaining({ course: candidate.course, students: [student] }),
  )
})

it('uses the Madrid calendar day for persistent attendance just after summer midnight', async () => {
  const clock = jest
    .spyOn(Date, 'now')
    .mockReturnValue(Date.parse('2026-07-01T22:30:00Z'))
  try {
    const listStudentPlannedSessions = jest
      .fn()
      .mockResolvedValue({ ok: true, value: [candidate] })
    const checkIn = jest.fn().mockResolvedValue({ ok: true, value: {} })
    const openSession = jest.fn().mockResolvedValue({ ok: true, value: {} })
    const submitNotice = jest.fn().mockResolvedValue({ ok: true, value: {} })
    const sdk = {
      usesPersistentDirectory: true,
      listStudentPlannedSessions,
      plannedAttendance: { checkIn, openSession },
      submitNotice,
    } as unknown as Sdk
    const service = new AttendanceService(sdk)
    await service.openSession('session', 'teacher@example.test')
    expect(openSession).toHaveBeenCalledWith(
      expect.objectContaining({
        actorEmail: 'teacher@example.test',
        sessionId: 'session',
      }),
    )
    await service.checkIn(student.email, '123456')
    expect(checkIn).toHaveBeenCalledWith(
      expect.objectContaining({ actorEmail: student.email }),
    )
    await service.submitNotice(student.email, {
      id: 'notice',
      kind: 'absence',
      date: '2026-07-02',
    })
    expect(submitNotice).toHaveBeenCalledWith(
      expect.objectContaining({ today: '2026-07-02' }),
    )
  } finally {
    clock.mockRestore()
  }
})

it('delegates historical attendance and receipt authorization to planned attendance', async () => {
  const listStudentAttendances = jest
    .fn()
    .mockResolvedValue({ ok: true, value: [] })
  const getCheckInReceipt = jest
    .fn()
    .mockResolvedValue({ ok: true, value: null })
  const sdk = {
    usesPersistentDirectory: true,
    plannedAttendance: { listStudentAttendances, getCheckInReceipt },
  } as unknown as Sdk
  const service = new AttendanceService(sdk)
  await expect(service.listStudentAttendances(student.email)).resolves.toEqual(
    [],
  )
  expect(listStudentAttendances).toHaveBeenCalledWith({
    actorEmail: student.email,
  })
  await expect(
    service.getCheckInReceipt(student.email, 'attempt'),
  ).rejects.toMatchObject({ status: 404 })
  expect(getCheckInReceipt).toHaveBeenCalledWith({
    actorEmail: student.email,
    attemptId: 'attempt',
    sessionId: undefined,
  })
})

it('filters personal notices to courses the student can still access', async () => {
  const listStudentCourses = jest.fn().mockResolvedValue({
    ok: true,
    value: { courses: [candidate.course], student },
  })
  const listStudentNotices = jest.fn().mockResolvedValue({
    ok: true,
    value: [
      { courseId: 'course', reason: 'Own course' },
      { courseId: 'foreign-course', reason: 'Foreign history' },
    ],
  })
  const sdk = {
    usesPersistentDirectory: true,
    listStudentCourses,
    listStudentNotices,
  } as unknown as Sdk
  const service = new AttendanceService(sdk)
  const notices = await service.listStudentNotices(student.email)
  expect(notices).toEqual([{ courseId: 'course', reason: 'Own course' }])
})
