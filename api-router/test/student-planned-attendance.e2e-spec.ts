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

it('limits historical attendance, notices and receipts to currently enrolled sessions and courses', async () => {
  const sdk = {
    usesPersistentDirectory: true,
    listStudentPlannedSessions: async () => ({ ok: true, value: [candidate] }),
    listStudentCourses: async () => ({
      ok: true,
      value: { courses: [candidate.course], student },
    }),
    listStudentNotices: async () => ({
      ok: true,
      value: [
        { courseId: 'course' },
        { courseId: 'other-organization-course' },
      ],
    }),
    teacherSessions: {
      listStudentAttendances: async () => ({
        ok: true,
        value: [
          { sessionId: 'session' },
          { sessionId: 'other-organization-session' },
        ],
      }),
      getCheckInReceipt: async () => ({
        ok: true,
        value: { sessionId: 'other-organization-session', receipt: {} },
      }),
    },
  } as unknown as Sdk
  const service = new AttendanceService(sdk)
  await expect(service.listStudentAttendances(student.email)).resolves.toEqual([
    { sessionId: 'session' },
  ])
  await expect(service.listStudentNotices(student.email)).resolves.toEqual([
    { courseId: 'course' },
  ])
  await expect(
    service.getCheckInReceipt(student.email, 'attempt'),
  ).rejects.toMatchObject({ status: 404 })
})

it('denies check-in without one open enrolled session and writes only to the selected session', async () => {
  const listStudentPlannedSessions = jest
    .fn()
    .mockResolvedValue({ ok: true, value: [] })
  const findOpenSessions = jest.fn().mockResolvedValue({ ok: true, value: [] })
  const checkIn = jest.fn().mockResolvedValue({ ok: true, value: {} })
  const sdk = {
    usesPersistentDirectory: true,
    listStudentPlannedSessions,
    teacherSessions: { findOpenSessions, checkIn },
  } as unknown as Sdk
  const service = new AttendanceService(sdk)
  await expect(service.checkIn(student.email, '123456')).rejects.toBeDefined()
  expect(checkIn).not.toHaveBeenCalled()
  listStudentPlannedSessions.mockResolvedValue({ ok: true, value: [candidate] })
  findOpenSessions.mockResolvedValue({ ok: true, value: [candidate.session] })
  await service.checkIn(student.email, '123456')
  expect(checkIn).toHaveBeenCalledWith(
    expect.objectContaining({
      sessionId: 'session',
      courseId: 'course',
      students: [student],
    }),
  )
  findOpenSessions.mockResolvedValue({
    ok: true,
    value: [candidate.session, candidate.session],
  })
  await expect(service.checkIn(student.email, '123456')).rejects.toBeDefined()
  expect(checkIn).toHaveBeenCalledTimes(1)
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
    const getTeacherAttendanceContexts = jest.fn().mockResolvedValue({
      ok: true,
      value: [{ session: candidate.session, students: [student] }],
    })
    const findOpenSessions = jest
      .fn()
      .mockResolvedValue({ ok: true, value: [candidate.session] })
    const checkIn = jest.fn().mockResolvedValue({ ok: true, value: {} })
    const openSession = jest.fn().mockResolvedValue({ ok: true, value: {} })
    const submitNotice = jest.fn().mockResolvedValue({ ok: true, value: {} })
    const sdk = {
      usesPersistentDirectory: true,
      listStudentPlannedSessions,
      getTeacherAttendanceContexts,
      teacherSessions: { findOpenSessions, checkIn, openSession },
      submitNotice,
    } as unknown as Sdk
    const service = new AttendanceService(sdk)
    await service.openSession('session', 'teacher@example.test')
    expect(openSession).toHaveBeenCalledWith(
      expect.objectContaining({ today: '2026-07-02' }),
    )
    await service.checkIn(student.email, '123456')
    expect(listStudentPlannedSessions).toHaveBeenCalledWith({
      actorEmail: student.email,
      date: '2026-07-02',
    })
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

it('filters historic attendance and receipts to the currently enrolled sessions', async () => {
  const listStudentPlannedSessions = jest
    .fn()
    .mockResolvedValue({ ok: true, value: [candidate] })
  const listStudentAttendances = jest.fn().mockResolvedValue({
    ok: true,
    value: [
      { sessionId: 'session', date: '2026-12-16', status: 'present' },
      { sessionId: 'foreign-session', date: '2026-12-16', status: 'present' },
    ],
  })
  const getCheckInReceipt = jest.fn().mockResolvedValue({
    ok: true,
    value: {
      sessionId: 'foreign-session',
      sessionDate: '2026-12-16',
      receipt: { status: 'present' },
    },
  })
  const sdk = {
    usesPersistentDirectory: true,
    listStudentPlannedSessions,
    teacherSessions: { listStudentAttendances, getCheckInReceipt },
  } as unknown as Sdk
  const service = new AttendanceService(sdk)
  const rows = await service.listStudentAttendances(student.email)
  expect(rows.map((row) => row.sessionId)).toEqual(['session'])
  await expect(
    service.getCheckInReceipt(student.email, 'attempt'),
  ).rejects.toMatchObject({ status: 404 })
  getCheckInReceipt.mockResolvedValue({
    ok: true,
    value: {
      sessionId: 'session',
      sessionDate: '2026-12-16',
      receipt: { status: 'present' },
    },
  })
  await expect(
    service.getCheckInReceipt(student.email, 'attempt'),
  ).resolves.toMatchObject({ sessionId: 'session' })
  listStudentPlannedSessions.mockResolvedValue({ ok: true, value: [] })
  await expect(service.listStudentAttendances(student.email)).resolves.toEqual(
    [],
  )
  await expect(
    service.getCheckInReceipt(student.email, 'attempt'),
  ).rejects.toMatchObject({ status: 404 })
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
