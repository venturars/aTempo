import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { createSdk, ok, type AdminDirectoryState, type AdminDirectoryStore, type Sdk } from 'atempo-sdk'
import request from 'supertest'
import type { App } from 'supertest/types'
import { AttendanceModule } from '../src/attendance/attendance.module'
import { AttendanceService } from '../src/attendance/attendance.service'
import { IdentityProvider } from '../src/auth/identity-provider'
import { configureApp } from '../src/configure-app'
import { MockApiModule } from '../src/mock-api/mock-api.module'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import { createTestTeacherSessionRepository } from './support/teacher-session-repository'
import { createTestClassNoticeRepository } from './support/class-notice-repository'

const coursePath = '/courses/course-ai-engineering'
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

  it('rejects roster reads and writes outside the actor scope with a persistent directory', async () => {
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

    const foreignCourse = '/courses/497f515e-7359-423a-bacb-d06037b8c2c6'
    const foreignSession = '/sessions/497f515e-7359-423a-bacb-d06037b8c2c7'
    const requests = [
      () => router.get(`${foreignCourse}/students`),
      () => router.get(`${foreignSession}/attendances`),
      () => router.post(`${foreignSession}/open`),
      () =>
        router
          .put(`${foreignSession}/attendances/${pendingStudent.id}`)
          .send({ status: 'absent' }),
      () => router.get(`${foreignCourse}/notices`),
    ]

    for (const route of requests) {
      const response = await route().set(teacher).expect(403)
      expect(response.body).toMatchObject({
        code: 'FORBIDDEN',
      })
      for (const student of state.people) {
        expect(response.text).not.toContain(student.email)
        expect(response.text).not.toContain(student.id)
        expect(response.text).not.toContain(
          `${student.firstName} ${student.lastName}`,
        )
      }
    }
    expect(save).not.toHaveBeenCalled()
  })

  it('lets an assigned teacher open a real session without exposing another course', async () => {
    const activeTeacher = {
      ...activeStudent,
      id: '497f515e-7359-423a-bacb-d06037b8c2c3',
      email: 'profesor@atempo.test',
      roles: ['teacher'],
    } satisfies AdminDirectoryState['people'][number]
    const courseId = '497f515e-7359-423a-bacb-d06037b8c2c4'
    const sessionId = '497f515e-7359-423a-bacb-d06037b8c2c5'
    const otherCourseId = '497f515e-7359-423a-bacb-d06037b8c2c6'
    const otherSessionId = '497f515e-7359-423a-bacb-d06037b8c2c7'
    const emptyCourseId = '497f515e-7359-423a-bacb-d06037b8c2c9'
    const now = Date.parse('2026-11-30T12:00:00Z')
    const today = '2026-11-30'
    const course = {
      id: courseId,
      organizationId: firstOrganization.id,
      name: 'Course',
      teacherId: activeTeacher.id,
      studentIds: [activeStudent.id],
      version: 1,
    }
    const session = {
      id: sessionId,
      organizationId: firstOrganization.id,
      courseId,
      date: today,
      startsAt: '09:00',
      endsAt: '18:00',
      room: 'Room',
    }
    const state: AdminDirectoryState = {
      version: 2,
      organizations: [firstOrganization],
      people: [activeTeacher, activeStudent],
      courses: [],
      enrollments: [],
      planningCourses: [
        course,
        { ...course, id: emptyCourseId },
        {
          ...course,
          id: otherCourseId,
          teacherId: '497f515e-7359-423a-bacb-d06037b8c2c8',
        },
      ],
      sessions: [
        session,
        { ...session, id: otherSessionId, courseId: otherCourseId },
      ],
    }
    let currentState = state
    let revision = 1
    const store: AdminDirectoryStore = {
      read: async () => ok({ revision, state: currentState }),
      save: async (patch) => {
        if (patch.revision !== revision) return ok(false)
        const changedSessions = patch.changes.upserts?.sessions ?? []
        currentState = {
          ...currentState,
          sessions: currentState.sessions.map(
            (item) => changedSessions.find((changed) => changed.id === item.id) ?? item,
          ),
        }
        revision += 1
        return ok(true)
      },
    }
    const router = await startRouter(
      createSdk({
        adminState: store,
        now: () => now,
        teacherSessionRepository: createTestTeacherSessionRepository(),
        classNoticeRepository: createTestClassNoticeRepository(),
      }),
      AttendanceModule,
    )
    const listed = await router
      .get(`/sessions?date=${today}`)
      .set(teacher)
      .expect(200)
    expect(listed.body.map((item: { id: string }) => item.id)).toEqual([
      sessionId,
    ])
    await router.post(`/sessions/${sessionId}/open`).set(teacher).expect(200)
    const roster = await router
      .get(`/sessions/${sessionId}/attendances`)
      .set(teacher)
      .expect(200)
    expect(roster.body).toMatchObject([{ studentId: activeStudent.id }])
    await router
      .get(`/courses/${emptyCourseId}/students`)
      .set(teacher)
      .expect(200)
    await router.get(`/courses/${courseId}/notices`).set(teacher).expect(200)
    await router
      .get(`/courses/${otherCourseId}/notices`)
      .set(teacher)
      .expect(404)
    await router
      .post(`/sessions/${otherSessionId}/open`)
      .set(teacher)
      .expect(404)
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

it('fails closed without isolated demo storage', async () => {
  const service = new AttendanceService(createSdk())
  await expect(
    service.listStudentAttendances('student@example.test'),
  ).rejects.toMatchObject({
    status: 403,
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
    listStudentPlannedSessions: async () => ({
      ok: true,
      value:
        pending.invitationStatus === 'active'
          ? [
              {
                session: { id: 'real-session' },
                student: {
                  studentId: pending.id,
                  email: pending.email,
                  name: 'Ada López',
                },
              },
            ]
          : [],
    }),
    teacherSessions: { listStudentAttendances },
  } as unknown as Sdk
  const service = new AttendanceService(sdk, [
    { studentId: 'demo-id', email: pending.email, name: 'Ada López' },
  ])

  await service.listStudentAttendances(pending.email)

  expect(listStudentAttendances).not.toHaveBeenCalled()

  pending.invitationStatus = 'active'
  await service.listStudentAttendances(pending.email)
  expect(listStudentAttendances).toHaveBeenLastCalledWith(
    expect.objectContaining({
      students: [
        expect.objectContaining({
          email: pending.email,
          studentId: pending.id,
        }),
      ],
    }),
  )
})
