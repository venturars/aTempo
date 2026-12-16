import { AttendanceService } from '../src/attendance/attendance.service'
import type { Sdk } from 'atempo-sdk'

it('keeps pending students available to teachers while excluding them from student history', async () => {
  const pending = {
    id: 'student-id',
    email: 'student@example.test',
    firstName: 'Ada',
    lastName: 'López',
    invitationStatus: 'pending',
  }
  const listAttendances = jest.fn().mockResolvedValue({ ok: true, value: [] })
  const correctAttendance = jest.fn().mockResolvedValue({ ok: true, value: {} })
  const listStudentAttendances = jest
    .fn()
    .mockResolvedValue({ ok: true, value: [] })
  const sdk = {
    listRosterStudents: async () => ({ ok: true, value: [pending] }),
    teacherSessions: {
      listAttendances,
      correctAttendance,
      listStudentAttendances,
    },
  } as unknown as Sdk
  const service = new AttendanceService(sdk)

  await service.listAttendances('session-id')
  await service.correctAttendance('session-id', pending.id, {
    status: 'absent',
    checkedInAt: null,
    reason: null,
  })
  await service.listStudentAttendances(pending.email)

  const student = expect.objectContaining({ studentId: pending.id })
  expect(listAttendances).toHaveBeenCalledWith(
    expect.objectContaining({ students: [student] }),
  )
  expect(correctAttendance).toHaveBeenCalledWith(
    expect.objectContaining({ students: [student] }),
  )
  expect(listStudentAttendances).toHaveBeenCalledWith(
    expect.objectContaining({ students: [] }),
  )
})

it('does not expose a pending student through the mock roster when the directory is persistent', async () => {
  const pending = {
    id: 'student-id',
    email: 'student@example.test',
    firstName: 'Ada',
    lastName: 'López',
    invitationStatus: 'pending',
  }
  const listStudentAttendances = jest
    .fn()
    .mockResolvedValue({ ok: true, value: [] })
  const sdk = {
    usesPersistentDirectory: true,
    normalizeEmail: (email: string) => email.trim().toLowerCase(),
    listRosterStudents: async () => ({ ok: true, value: [pending] }),
    teacherSessions: { listStudentAttendances },
  } as unknown as Sdk
  const service = new AttendanceService(sdk, [
    { studentId: pending.id, email: pending.email, name: 'Ada López' },
  ])

  await service.listStudentAttendances(pending.email)

  expect(listStudentAttendances).toHaveBeenCalledWith(
    expect.objectContaining({ students: [] }),
  )

  pending.invitationStatus = 'active'
  await service.listStudentAttendances(pending.email)
  expect(listStudentAttendances).toHaveBeenLastCalledWith(
    expect.objectContaining({
      students: [expect.objectContaining({ email: pending.email })],
    }),
  )
})
