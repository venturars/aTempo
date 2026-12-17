import { INestApplication, Logger, UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
  createSdk,
  ok,
  type AdminDirectoryState,
  type AdminDirectoryStore,
} from 'atempo-sdk'
import request from 'supertest'
import type { App } from 'supertest/types'
import { IdentityProvider } from '../src/auth/identity-provider'
import { configureApp } from '../src/configure-app'
import { CourseModule } from '../src/course/course.module'
import { MockApiModule } from '../src/mock-api/mock-api.module'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import { MOCK_ATTENDANCE_SDK } from '../src/attendance/mock-roster.token'
import { configuredWebOrigin } from '../src/shared/cookies'
import { createTestClassNoticeRepository } from './support/class-notice-repository'
import { createTestTeacherSessionRepository } from './support/teacher-session-repository'

const now = Date.parse('2026-11-30T08:05:00Z')
const nextDay = '2026-12-01'
const adaNoticeId = '5b1f0c2e-8d4a-4f6b-9a3e-2c7d1e0f4a11'
const victorNoticeId = 'b7e2a9d4-1c3f-4e8a-8b5d-6f0a2c9e1d37'
const apiSqliteUrl = 'http://api-sqlite.test:3002'
const privateReason = 'cita medica de Ada'
const teacher = { Authorization: 'Bearer test-teacher' }
const ada = { Authorization: 'Bearer test-ada' }
const victor = { Authorization: 'Bearer test-victor' }
const adaCookie = 'atempo_access=test-ada'
const otherOrigin = 'https://otro.example.test'
const identities = new Map([
  ['test-teacher', { email: 'profesor@atempo.test', emailVerified: true }],
  ['test-ada', { email: 'ada.lopez@clase.test', emailVerified: true }],
  ['test-victor', { email: 'victor-chang@atempo.test', emailVerified: true }],
  [
    'test-ada-unverified',
    { email: 'ada.lopez@clase.test', emailVerified: false },
  ],
  ['test-outsider', { email: 'intruso@atempo.test', emailVerified: true }],
])
const lateNotice = {
  id: adaNoticeId,
  kind: 'late',
  date: nextDay,
  arrivalTime: '09:30',
  reason: privateReason,
}

const serviceUnavailableCode = 'SERVICE_UNAVAILABLE'

describe('Student notices (e2e)', () => {
  let app: INestApplication<App> | undefined
  let logged: jest.SpyInstance

  async function startRouter(input: Parameters<typeof createSdk>[0]) {
    await app?.close()
    const sdk = createSdk({
      readPostgresApiUrl: () => 'http://postgres.test',
      fetch: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: 'ok', postgres: 'ok' }),
      }),
      ...input,
    })
    const moduleRef = await Test.createTestingModule({
      imports: [MockApiModule, CourseModule],
    })
      .overrideProvider(ATEMPO_SDK)
      .useValue(sdk)
      .overrideProvider(MOCK_ATTENDANCE_SDK)
      .useValue(sdk)
      .overrideProvider(IdentityProvider)
      .useValue({
        verifyAccessToken: async (token: string) => {
          const identity = identities.get(token)
          if (identity === undefined) {
            throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
          }
          return identity
        },
      })
      .compile()
    app = moduleRef.createNestApplication()
    configureApp(app)
    await app.init()
    logged = jest.spyOn(Logger.prototype, 'error').mockImplementation()
    return request(app.getHttpServer())
  }

  // Una base en memoria, como si la SQLite del servicio respondiera bien.
  function startWithMemoryStore() {
    return startRouter({
      classNoticeRepository: createTestClassNoticeRepository(),
    })
  }

  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(now)
  })

  afterEach(async () => {
    await app?.close()
    app = undefined
    jest.restoreAllMocks()
  })

  it('retains a notice after the last session is removed until the student is unenrolled', async () => {
    const organizationId = '00000000-0000-4000-8000-000000000001'
    const studentId = '00000000-0000-4000-8000-000000000002'
    const teacherId = '00000000-0000-4000-8000-000000000003'
    const courseId = '00000000-0000-4000-8000-000000000004'
    const otherCourseId = '00000000-0000-4000-8000-000000000005'
    const foreignOrganizationId = '00000000-0000-4000-8000-000000000012'
    const foreignCourseId = '00000000-0000-4000-8000-000000000009'
    const otherStudentId = '00000000-0000-4000-8000-000000000011'
    const sessionId = '00000000-0000-4000-8000-000000000006'
    const person = {
      organizationId,
      identificationDocument: '11223344C',
      firstName: 'Ada',
      lastName: 'López',
      birthDate: null,
      phone: null,
      invitationStatus: 'active' as const,
    }
    let state: AdminDirectoryState = {
      version: 2,
      organizations: [
        { id: organizationId, name: 'Academia', taxId: 'B87654321' },
        {
          id: foreignOrganizationId,
          name: 'Otra academia',
          taxId: 'B12345678',
        },
      ],
      people: [
        {
          ...person,
          id: studentId,
          email: 'ada.lopez@clase.test',
          roles: ['student'],
        },
        {
          ...person,
          id: teacherId,
          email: 'profesor@atempo.test',
          roles: ['teacher', 'organization_admin'],
        },
        {
          ...person,
          id: otherStudentId,
          email: 'victor-chang@atempo.test',
          roles: ['student'],
        },
      ],
      courses: [],
      enrollments: [],
      planningCourseReceipts: [],
      planningCourses: [
        {
          id: courseId,
          organizationId,
          name: 'Álgebra',
          teacherId,
          studentIds: [studentId],
          version: 1,
        },
        {
          id: otherCourseId,
          organizationId,
          name: 'Historia',
          teacherId,
          studentIds: [studentId],
          version: 1,
        },
        {
          id: foreignCourseId,
          organizationId: foreignOrganizationId,
          name: 'Curso ajeno',
          teacherId,
          studentIds: [studentId],
          version: 1,
        },
      ],
      sessions: [
        {
          id: sessionId,
          organizationId,
          courseId,
          date: nextDay,
          startsAt: '09:00',
          endsAt: '10:00',
          room: 'Aula',
          version: 1,
        },
        {
          id: '00000000-0000-4000-8000-000000000007',
          organizationId,
          courseId: otherCourseId,
          date: '2026-12-02',
          startsAt: '09:00',
          endsAt: '10:00',
          room: 'Aula',
          version: 1,
        },
      ],
    }
    let revision = 1
    const adminState: AdminDirectoryStore = {
      read: async () => ok({ revision, state }),
      save: async ({ changes }) => {
        state = {
          ...state,
          sessions: state.sessions.filter(
            ({ id }) => !changes.deletes?.sessions?.includes(id),
          ),
          planningCourses: state.planningCourses.map(
            (course) =>
              changes.upserts?.planningCourses?.find(
                ({ id }) => id === course.id,
              ) ?? course,
          ),
        }
        revision += 1
        return ok(true)
      },
    }
    const notices = createTestClassNoticeRepository()
    await notices.add({
      id: '00000000-0000-4000-8000-000000000008',
      courseId: foreignCourseId,
      studentId,
      kind: 'absence',
      date: nextDay,
      arrivalTime: null,
      reason: null,
      createdAt: new Date(now).toISOString(),
    })
    await notices.add({
      id: '00000000-0000-4000-8000-000000000010',
      courseId,
      studentId: otherStudentId,
      kind: 'absence',
      date: nextDay,
      arrivalTime: null,
      reason: null,
      createdAt: new Date(now).toISOString(),
    })
    const router = await startRouter({
      adminState,
      classNoticeRepository: notices,
      teacherSessionRepository: createTestTeacherSessionRepository(),
    })
    await router
      .post('/students/me/notices')
      .set(ada)
      .send(lateNotice)
      .expect(201)
    const path = `/organizations/${organizationId}/courses/${courseId}`
    await router
      .delete(`${path}/sessions/${sessionId}`)
      .set(teacher)
      .expect(204)
    const afterRemoval = await router
      .get('/students/me/notices')
      .set(ada)
      .expect(200)
    const otherStudentNotices = await router
      .get('/students/me/notices')
      .set(victor)
      .expect(200)
    expect(otherStudentNotices.body).toEqual([])
    expect(afterRemoval.body).toEqual([
      expect.objectContaining({ id: adaNoticeId, courseName: 'Álgebra' }),
    ])
    await router
      .post('/students/me/notices')
      .set(ada)
      .send({ ...lateNotice, id: victorNoticeId })
      .expect(403)
    await router
      .patch(`${path}?view=planning`)
      .set(teacher)
      .send({ version: 1, student_ids: [] })
      .expect(200)
    const afterUnenrollment = await router
      .get('/students/me/notices')
      .set(ada)
      .expect(200)
    expect(afterUnenrollment.body).toEqual([])
    await router
      .patch(
        `/organizations/${organizationId}/courses/${otherCourseId}?view=planning`,
      )
      .set(teacher)
      .send({ version: 1, student_ids: [] })
      .expect(200)
    const noCourses = await router
      .get('/students/me/notices')
      .set(ada)
      .expect(200)
    expect(noCourses.body).toEqual([])

    // Real weekend classes follow the authenticated student's planning, not the demo calendar.
    state = {
      ...state,
      planningCourses: state.planningCourses.map((course) =>
        course.id === courseId
          ? { ...course, studentIds: [studentId] }
          : course,
      ),
      sessions: ['2026-12-05', '2026-12-06'].map((date, index) => ({
        id: `00000000-0000-4000-8000-00000000002${index}`,
        organizationId,
        courseId,
        date,
        startsAt: '09:00',
        endsAt: '10:00',
        room: 'Aula',
        version: 1,
      })),
    }
    revision += 1
    await router
      .post('/students/me/notices')
      .set(ada)
      .send({
        id: '00000000-0000-4000-8000-000000000030',
        kind: 'absence',
        date: '2026-12-05',
        reason: 'Viaje',
      })
      .expect(201)
    await router
      .post('/students/me/notices')
      .set(ada)
      .send({
        id: '00000000-0000-4000-8000-000000000031',
        kind: 'late',
        date: '2026-12-06',
        arrivalTime: '09:30',
      })
      .expect(201)
    await router
      .post('/students/me/notices')
      .set(ada)
      .send({
        id: '00000000-0000-4000-8000-000000000032',
        kind: 'absence',
        date: '2026-12-12',
        allowWeekendClasses: true,
      })
      .expect(403)
    await router
      .post('/students/me/notices')
      .set(victor)
      .send({
        id: '00000000-0000-4000-8000-000000000033',
        kind: 'absence',
        date: '2026-12-05',
      })
      .expect(403)
    state = {
      ...state,
      sessions: [
        ...state.sessions,
        {
          ...state.sessions[0],
          id: '00000000-0000-4000-8000-000000000034',
        },
      ],
    }
    revision += 1
    await router
      .post('/students/me/notices')
      .set(ada)
      .send({
        id: '00000000-0000-4000-8000-000000000035',
        kind: 'absence',
        date: '2026-12-05',
      })
      .expect(403)
    state = {
      ...state,
      sessions: [
        {
          ...state.sessions[0],
          id: '00000000-0000-4000-8000-000000000036',
          organizationId: foreignOrganizationId,
          courseId: foreignCourseId,
        },
      ],
    }
    revision += 1
    await router
      .post('/students/me/notices')
      .set(ada)
      .send({
        id: '00000000-0000-4000-8000-000000000037',
        kind: 'absence',
        date: '2026-12-05',
      })
      .expect(403)
  })

  it.each(['2026-12-05', '2026-12-06'])(
    'rejects demo notices on %s',
    async (date) => {
      const router = await startWithMemoryStore()
      await router
        .post('/students/me/notices')
        .set(ada)
        .send({
          ...lateNotice,
          date,
        })
        .expect(400)
    },
  )

  it('keeps one notice when the same id is sent twice', async () => {
    const router = await startWithMemoryStore()

    await router
      .post('/students/me/notices')
      .set(ada)
      .send(lateNotice)
      .expect(201)
    const resent = await router
      .post('/students/me/notices')
      .set(ada)
      .send(lateNotice)
      .expect(200)
    const list = await router
      .get('/courses/course-ai-engineering/notices')
      .set(teacher)
      .expect(200)

    expect(resent.body).toMatchObject({
      id: adaNoticeId,
      reason: privateReason,
    })
    expect(list.body).toHaveLength(1)
  })

  it('answers 409 when the id is reused with other data and keeps the first notice', async () => {
    const router = await startWithMemoryStore()
    await router
      .post('/students/me/notices')
      .set(ada)
      .send(lateNotice)
      .expect(201)

    const changed = await router
      .post('/students/me/notices')
      .set(ada)
      .send({ ...lateNotice, reason: 'otro motivo' })
      .expect(409)
    const list = await router
      .get('/courses/course-ai-engineering/notices')
      .set(teacher)
      .expect(200)

    expect(changed.body.code).toBe('NOTICE_ID_TAKEN')
    expect(list.body).toEqual([
      expect.objectContaining({ reason: privateReason }),
    ])
  })

  it('only the class teacher reads the class notices', async () => {
    const router = await startWithMemoryStore()
    await router
      .post('/students/me/notices')
      .set(ada)
      .send(lateNotice)
      .expect(201)
    const path = '/courses/course-ai-engineering/notices'

    const listed = await router.get(path).set(teacher).expect(200)
    expect(listed.body).toEqual([expect.objectContaining({ id: adaNoticeId })])
    expect(listed.headers['cache-control']).toBe('no-store')

    for (const headers of [
      ada,
      victor,
      { Authorization: 'Bearer test-ada-unverified' },
    ]) {
      const rejected = await router.get(path).set(headers).expect(403)
      expect(JSON.stringify(rejected.body)).not.toContain(privateReason)
    }
    await router.get(path).expect(401)
    const invalid = await router
      .get(path)
      .set({ Authorization: 'Bearer token-invalido' })
      .expect(401)
    expect(JSON.stringify(invalid.body)).not.toContain(privateReason)
  })

  it('a student reads only their own notices', async () => {
    const router = await startWithMemoryStore()
    await router
      .post('/students/me/notices')
      .set(ada)
      .send(lateNotice)
      .expect(201)
    await router
      .post('/students/me/notices')
      .set(victor)
      .send({ id: victorNoticeId, kind: 'absence', date: nextDay })
      .expect(201)

    const adaNotices = await router
      .get('/students/me/notices')
      .set(ada)
      .expect(200)
    const victorNotices = await router
      .get('/students/me/notices')
      .set(victor)
      .expect(200)

    expect(adaNotices.body.map(({ id }: { id: string }) => id)).toEqual([
      adaNoticeId,
    ])
    expect(victorNotices.body.map(({ id }: { id: string }) => id)).toEqual([
      victorNoticeId,
    ])
    expect(adaNotices.headers['cache-control']).toBe('no-store')
  })

  it('logs a store failure with its code only, without notice data', async () => {
    const cause = Object.assign(
      new Error(`connect ECONNREFUSED ${apiSqliteUrl} ${privateReason}`),
      { code: 'ECONNREFUSED' },
    )
    const router = await startRouter({
      readSqliteApiUrl: () => apiSqliteUrl,
      readSqliteServiceToken: () => 'service-token-test',
      sqliteFetch: async () => {
        throw cause
      },
    })

    await router
      .post('/students/me/notices')
      .set(ada)
      .send(lateNotice)
      .expect(503)

    expect(logged).toHaveBeenCalledTimes(1)
    const line = logged.mock.calls[0].join('\n')
    expect(line).toContain('PERSISTENCE')
    expect(line).toContain('SQLITE_API_REQUEST_FAILED')
    for (const secret of [
      privateReason,
      'ada.lopez@clase.test',
      adaNoticeId,
      apiSqliteUrl,
      'ECONNREFUSED',
    ]) {
      expect(line).not.toContain(secret)
    }
  })

  it('answers 503 and calls nothing when the service token is missing', async () => {
    const sqliteFetch = jest.fn()
    const router = await startRouter({
      readSqliteApiUrl: () => apiSqliteUrl,
      readSqliteServiceToken: () => undefined,
      sqliteFetch,
    })

    const sent = await router
      .post('/students/me/notices')
      .set(ada)
      .send(lateNotice)
      .expect(503)
    const read = await router.get('/students/me/notices').set(ada).expect(503)
    await router
      .get('/courses/course-ai-engineering/notices')
      .set(teacher)
      .expect(503)

    expect(sent.body.code).toBe(serviceUnavailableCode)
    expect(read.body.code).toBe(serviceUnavailableCode)
    expect(sqliteFetch).not.toHaveBeenCalled()
  })

  it('answers 503, never 401, when api-sqlite rejects the service token', async () => {
    const router = await startRouter({
      readSqliteApiUrl: () => apiSqliteUrl,
      readSqliteServiceToken: () => 'otro-token',
      sqliteFetch: async () => ({
        status: 401,
        json: async () => ({ code: 'unauthorized' }),
      }),
    })

    const sent = await router
      .post('/students/me/notices')
      .set(ada)
      .send(lateNotice)
      .expect(503)
    await router.get('/students/me/notices').set(ada).expect(503)

    expect(sent.body.code).toBe(serviceUnavailableCode)
    expect(JSON.stringify(sent.body)).not.toContain(privateReason)
  })

  describe('with the web session cookie', () => {
    const webNotice = { ...lateNotice, expected_email: 'ada.lopez@clase.test' }

    it('rejects a send from another origin and stores nothing', async () => {
      const router = await startWithMemoryStore()

      const rejected = await router
        .post('/students/me/notices')
        .set('Cookie', adaCookie)
        .set('Origin', otherOrigin)
        .send(webNotice)
        .expect(403)
      const read = await router.get('/students/me/notices').set(ada).expect(200)

      expect(rejected.body.code).toBe('WEB_ORIGIN_NOT_ALLOWED')
      expect(read.body).toHaveLength(0)
    })

    it('requires expected_email on a send', async () => {
      const router = await startWithMemoryStore()

      const rejected = await router
        .post('/students/me/notices')
        .set('Cookie', adaCookie)
        .set('Origin', configuredWebOrigin())
        .send(lateNotice)
        .expect(400)

      expect(rejected.body.code).toBe('VALIDATION_FAILED')
    })

    it('answers 409 when the session account changed and stores nothing', async () => {
      const router = await startWithMemoryStore()

      const changed = await router
        .post('/students/me/notices')
        .set('Cookie', adaCookie)
        .set('Origin', configuredWebOrigin())
        .send({ ...webNotice, expected_email: 'otra@clase.test' })
        .expect(409)
      const read = await router.get('/students/me/notices').set(ada).expect(200)

      expect(changed.body.code).toBe('WEB_SESSION_CHANGED')
      expect(read.body).toHaveLength(0)
    })

    it('saves a send from the web origin', async () => {
      const router = await startWithMemoryStore()

      await router
        .post('/students/me/notices')
        .set('Cookie', adaCookie)
        .set('Origin', configuredWebOrigin())
        .send(webNotice)
        .expect(201)
      const read = await router.get('/students/me/notices').set(ada).expect(200)

      expect(read.body).toHaveLength(1)
    })

    it('reads the own notices with the student email header', async () => {
      const router = await startWithMemoryStore()

      const read = await router
        .get('/students/me/notices')
        .set('Cookie', adaCookie)
        .expect(200)

      expect(read.headers['x-atempo-student-email']).toBe(
        encodeURIComponent('ada.lopez@clase.test'),
      )
      expect(read.headers['cache-control']).toBe('no-store')
    })

    it('rejects a read from another origin', async () => {
      const router = await startWithMemoryStore()

      const rejected = await router
        .get('/students/me/notices')
        .set('Cookie', adaCookie)
        .set('Origin', otherOrigin)
        .expect(403)

      expect(rejected.body.code).toBe('WEB_ORIGIN_NOT_ALLOWED')
    })
  })
})
