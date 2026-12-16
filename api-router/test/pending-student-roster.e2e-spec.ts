import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { createSdk, type AdminDirectoryState, type Sdk } from 'atempo-sdk'
import request from 'supertest'
import type { App } from 'supertest/types'
import { AttendanceModule } from '../src/attendance/attendance.module'
import { AttendanceService } from '../src/attendance/attendance.service'
import { IdentityProvider } from '../src/auth/identity-provider'
import { configureApp } from '../src/configure-app'
import { MockApiModule } from '../src/mock-api/mock-api.module'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'

const coursePath = '/courses/course-ai-engineering'
const sessionPath = '/sessions/session-2026-11-30'
const teacher = { Authorization: 'Bearer test-teacher' }

const firstOrganization = {
  id: '497f515e-7359-423a-bacb-d06037b8c2bf',
  name: 'Primera organización de prueba',
  taxId: 'B87654321',
}
const secondOrganization = {
  id: '497f515e-7359-423a-bacb-d06037b8c2c0',
  name: 'Segunda organización de prueba',
  taxId: 'A12345678',
}
const activeStudent = {
  id: '497f515e-7359-423a-bacb-d06037b8c2c1',
  organizationId: firstOrganization.id,
  email: 'active-student@example.test',
  identificationDocument: '11223344C',
  firstName: 'Nadia',
  lastName: 'Rocha',
  birthDate: null,
  phone: null,
  invitationStatus: 'active',
  roles: ['student'],
} satisfies AdminDirectoryState['people'][number]
const pendingStudent = {
  ...activeStudent,
  id: '497f515e-7359-423a-bacb-d06037b8c2c2',
  organizationId: secondOrganization.id,
  email: 'pending-student@example.test',
  identificationDocument: '22334455D',
  firstName: 'Luis',
  lastName: 'García',
  invitationStatus: 'pending',
} satisfies AdminDirectoryState['people'][number]

describe('Example course roster isolation (HTTP)', () => {
  let app: INestApplication<App> | undefined

  async function startRouter(sdk: Sdk, rootModule = MockApiModule) {
    const moduleRef = await Test.createTestingModule({
      imports: [rootModule],
    })
      .overrideProvider(ATEMPO_SDK)
      .useValue(sdk)
      .overrideProvider(IdentityProvider)
      .useValue({
        verifyAccessToken: async () => ({
          email: 'profesor@atempo.test',
          emailVerified: true,
        }),
      })
      .compile()

    app = moduleRef.createNestApplication()
    configureApp(app)
    await app.init()
    return request(app.getHttpServer())
  }

  afterEach(async () => {
    await app?.close()
  })

  it('rejects example roster reads and writes before loading the persistent directory', async () => {
    const state: AdminDirectoryState = {
      version: 2,
      organizations: [firstOrganization, secondOrganization],
      people: [activeStudent, pendingStudent],
      courses: [],
      enrollments: [],
      planningCourses: [],
      sessions: [],
    }
    const read = jest.fn().mockResolvedValue({
      ok: true,
      value: { revision: 1, state },
    })
    const save = jest.fn()
    const router = await startRouter(
      createSdk({ adminState: { read, save } }),
      AttendanceModule,
    )

    const requests = [
      () => router.get(`${coursePath}/students`),
      () => router.get(`${sessionPath}/attendances`),
      () => router.post(`${sessionPath}/open`),
      () =>
        router
          .put(`${sessionPath}/attendances/${pendingStudent.id}`)
          .send({ status: 'absent' }),
      () => router.get(`${coursePath}/notices`),
    ]

    for (const route of requests) {
      const response = await route().set(teacher).expect(403)
      expect(response.body).toMatchObject({
        code: 'ATTENDANCE_SCOPE_UNAVAILABLE',
      })
      for (const student of state.people) {
        expect(response.text).not.toContain(student.email)
        expect(response.text).not.toContain(student.id)
        expect(response.text).not.toContain(
          `${student.firstName} ${student.lastName}`,
        )
      }
    }
    expect(read).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it('returns the example roster in demo mode and rejects an unknown course', async () => {
    const router = await startRouter(createSdk())

    const response = await router
      .get(`${coursePath}/students`)
      .set(teacher)
      .expect(200)
    expect(response.body).toContainEqual({
      studentId: 'student-ada-lopez',
      name: 'Ada López',
      email: 'ada.lopez@clase.test',
    })
    await router
      .get('/courses/unknown-course/students')
      .set(teacher)
      .expect(404)
      .expect(({ body }) => expect(body.code).toBe('COURSE_NOT_FOUND'))
  })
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
