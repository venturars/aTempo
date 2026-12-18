import { INestApplication, UnauthorizedException } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import { AppError, createSdk, err, ok } from 'atempo-sdk'
import type { AdminDirectoryState } from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { configureApp } from '../src/configure-app'
import { MockApiModule } from '../src/mock-api/mock-api.module'
import { AuthService } from '../src/auth/auth.service'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import { createTestTeacherSessionRepository } from './support/teacher-session-repository'
import {
  codeForPeriod,
  codePeriodOf,
  sampleDay,
} from '../src/mock-api/sample-data'

describe('Mock API v1 (e2e)', () => {
  let app: INestApplication<App>
  const today = sampleDay()
  const sessionId = `session-${today}`
  const studentId = 'student-victor-chang'
  const auth = { Authorization: 'Bearer teacher-token' }

  beforeEach(async () => {
    // POST /check-ins saca el correo del token; aquí cada token es un correo fijo.
    const emailsByToken: Record<string, string> = {
      'Bearer teacher-token': 'profesor@atempo.test',
      'Bearer test-token': 'victor-chang@atempo.test',
      'Bearer ada-token': 'ada.lopez@clase.test',
      'Bearer outsider-token': 'nadie@otra.test',
    }
    const getEmail = async (authorization?: string) => {
      const email = emailsByToken[authorization ?? '']
      if (email === undefined) {
        throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
      }
      return email
    }
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [MockApiModule],
    })
      .overrideProvider(ATEMPO_SDK)
      .useValue(
        createSdk({
          teacherSessionRepository: createTestTeacherSessionRepository(),
        }),
      )
      .overrideProvider(AuthService)
      .useValue({
        requireEmailOwnership: getEmail,
        getCheckInEmail: getEmail,
        getCheckInStudentEmail: getEmail,
        getDirectoryEmail: getEmail,
      })
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await app.close()
  })

  it('keeps demo access isolated from historical records in shared storage', async () => {
    const sharedSdk = app.get<ReturnType<typeof createSdk>>(ATEMPO_SDK)
    const historicalNotice = {
      id: 'historical-notice',
      courseId: 'course-ai-engineering',
      courseName: 'AI Engineering',
      studentId: 'real-student',
      studentName: 'Real student',
      kind: 'absence' as const,
      date: today,
      arrivalTime: null,
      reason: 'Private historical reason',
      createdAt: '2026-11-23T07:45:00.000Z',
    }
    const readNotices = jest
      .spyOn(sharedSdk, 'listCourseNotices')
      .mockResolvedValue(ok([historicalNotice]))
    const readAttendance = jest.spyOn(
      sharedSdk.teacherSessions,
      'listAttendances',
    )

    const notices = await request(app.getHttpServer())
      .get('/courses/course-ai-engineering/notices')
      .set(auth)
      .expect(200)
    expect(notices.body).toEqual([])
    await request(app.getHttpServer())
      .get(`/sessions/${sessionId}/attendances`)
      .set(auth)
      .expect(200)
    expect(readNotices).not.toHaveBeenCalled()
    expect(readAttendance).not.toHaveBeenCalled()
  })

  it('keeps demo sessions and notices separate between instances and after restart', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-30T08:05:00Z'))
    const lifecycleDay = sampleDay()
    const lifecycleSessionId = `session-${lifecycleDay}`
    async function startDemo(): Promise<INestApplication<App>> {
      const fixture = await Test.createTestingModule({
        imports: [MockApiModule],
      })
        .overrideProvider(ATEMPO_SDK)
        .useValue(createSdk())
        .overrideProvider(AuthService)
        .useValue({
          requireEmailOwnership: async (authorization?: string) =>
            authorization === 'Bearer ada-token'
              ? 'ada.lopez@clase.test'
              : 'profesor@atempo.test',
          getDirectoryEmail: async (authorization?: string) =>
            authorization === 'Bearer ada-token'
              ? 'ada.lopez@clase.test'
              : 'profesor@atempo.test',
        })
        .compile()
      const instance = fixture.createNestApplication<INestApplication<App>>()
      configureApp(instance)
      await instance.init()
      return instance
    }
    const first = await startDemo()
    let second = await startDemo()
    try {
      await request(first.getHttpServer())
        .post(`/sessions/${lifecycleSessionId}/open`)
        .set(auth)
        .expect(200)
      await request(first.getHttpServer())
        .post('/students/me/notices')
        .set('Authorization', 'Bearer ada-token')
        .send({
          id: '5b1f0c2e-8d4a-4f6b-9a3e-2c7d1e0f4a11',
          kind: 'absence',
          date: '2026-12-01',
        })
        .expect(201)
      const assertEmpty = async (instance: INestApplication<App>) => {
        const sessions = await request(instance.getHttpServer())
          .get(`/sessions?date=${lifecycleDay}`)
          .set(auth)
          .expect(200)
        expect(sessions.body[0].state).toBe('scheduled')
        const notices = await request(instance.getHttpServer())
          .get('/courses/course-ai-engineering/notices')
          .set(auth)
          .expect(200)
        expect(notices.body).toEqual([])
      }
      await assertEmpty(second)
      await request(second.getHttpServer())
        .post(`/sessions/${lifecycleSessionId}/open`)
        .set(auth)
        .expect(200)
      await request(second.getHttpServer())
        .post('/students/me/notices')
        .set('Authorization', 'Bearer ada-token')
        .send({
          id: 'b7e2a9d4-1c3f-4e8a-8b5d-6f0a2c9e1d37',
          kind: 'absence',
          date: '2026-12-01',
        })
        .expect(201)
      await second.close()
      second = await startDemo()
      await assertEmpty(second)
      const firstSessions = await request(first.getHttpServer())
        .get(`/sessions?date=${lifecycleDay}`)
        .set(auth)
        .expect(200)
      expect(firstSessions.body[0].state).toBe('open')
      const firstNotices = await request(first.getHttpServer())
        .get('/courses/course-ai-engineering/notices')
        .set(auth)
        .expect(200)
      expect(firstNotices.body).toHaveLength(1)
    } finally {
      await first.close()
      await second.close()
    }
  })

  it('denies demo attendance when the directory mode is unknown', async () => {
    const sdk = app.get<ReturnType<typeof createSdk>>(ATEMPO_SDK)
    Object.defineProperty(sdk, 'usesPersistentDirectory', {
      value: undefined,
      configurable: true,
    })
    const lookup = jest.spyOn(sdk, 'hasDirectoryPerson')
    await request(app.getHttpServer())
      .get(`/sessions?date=${today}`)
      .set(auth)
      .expect(403)
    await request(app.getHttpServer())
      .get('/students/me/attendances')
      .set('Authorization', 'Bearer ada-token')
      .expect(403)
    await request(app.getHttpServer())
      .get(`/sessions?date=${today}`)
      .set('Cookie', 'atempo_access=teacher-token')
      .set('Origin', 'http://localhost:5191')
      .expect(403)
    await request(app.getHttpServer())
      .get('/students/me/attendances')
      .set('Cookie', 'atempo_access=ada-token')
      .set('Origin', 'http://localhost:5191')
      .expect(403)
    expect(lookup).not.toHaveBeenCalled()
  })

  it('denies demo access to directory accounts and when directory lookup fails', async () => {
    const sdk = app.get<ReturnType<typeof createSdk>>(ATEMPO_SDK)
    jest
      .spyOn(sdk, 'hasDirectoryPerson')
      .mockResolvedValueOnce(ok(true))
      .mockResolvedValueOnce(err(new AppError('PERSISTENCE', 'Unavailable')))
    await request(app.getHttpServer())
      .get(`/sessions?date=${today}`)
      .set(auth)
      .expect(403)
    await request(app.getHttpServer())
      .get(`/sessions?date=${today}`)
      .set(auth)
      .expect(403)
  })

  it('denies demo reads and writes in a persistent or unknown directory mode', async () => {
    const sdk = app.get<ReturnType<typeof createSdk>>(ATEMPO_SDK)
    const lookup = jest
      .spyOn(sdk, 'hasDirectoryPerson')
      .mockResolvedValue(ok(false))
    for (const mode of [true, undefined]) {
      Object.assign(sdk, { usesPersistentDirectory: mode })
      for (const credential of ['bearer', 'cookie']) {
        for (const method of ['get', 'post'] as const) {
          const path =
            method === 'get'
              ? `/sessions?date=${today}`
              : `/sessions/${sessionId}/open`
          const call = request(app.getHttpServer())[method](path)
          if (credential === 'bearer') call.set(auth)
          else
            call
              .set('Cookie', 'atempo_access=teacher-token')
              .set('Origin', 'http://localhost:5191')
          await call.send({}).expect(403)
        }
      }
    }
    expect(lookup).not.toHaveBeenCalled()
  })

  it('reserves teacher sessions and student notices to their demo roles', async () => {
    for (const kind of ['bearer', 'cookie'] as const) {
      const callAs = (path: string, token: string) => {
        const call = request(app.getHttpServer()).get(path)
        return kind === 'bearer'
          ? call.set('Authorization', `Bearer ${token}`)
          : call
              .set('Cookie', `atempo_access=${token}`)
              .set('Origin', 'http://localhost:5191')
      }
      await callAs(`/sessions?date=${today}`, 'teacher-token').expect(200)
      await callAs(`/sessions?date=${today}`, 'ada-token').expect(403)
      await callAs('/students/me/notices', 'ada-token').expect(200)
      await callAs('/students/me/notices', 'teacher-token').expect(403)
    }
  })

  it('denies every attendance read and write to directory accounts using bearer or web cookies', async () => {
    const sdk = app.get<ReturnType<typeof createSdk>>(ATEMPO_SDK)
    jest.spyOn(sdk, 'hasDirectoryPerson').mockResolvedValue(ok(true))
    const paths = [
      ['get', `/sessions?date=${today}`],
      ['get', `/sessions/${sessionId}`],
      ['get', `/sessions/${sessionId}/attendances`],
      ['get', `/sessions/${sessionId}/check-in-code`],
      ['post', `/sessions/${sessionId}/open`],
      ['post', `/sessions/${sessionId}/close`],
      ['put', `/sessions/${sessionId}/attendances/${studentId}`],
      ['get', '/courses/course-ai-engineering/students'],
      ['get', '/courses/course-ai-engineering/notices'],
      ['get', '/students/me/attendances'],
      ['get', '/students/me/notices'],
      ['post', '/students/me/notices'],
      ['post', '/check-ins'],
      ['post', '/check-ins/receipt'],
    ] as const
    for (const [method, path] of paths) {
      for (const kind of ['bearer', 'cookie'] as const) {
        const call = request(app.getHttpServer())[method](path)
        if (kind === 'bearer') call.set('Authorization', 'Bearer teacher-token')
        else
          call
            .set('Cookie', 'atempo_access=teacher-token')
            .set('Origin', 'http://localhost:5191')
        const response = await call.send({})
        expect({ path, kind, status: response.status }).toEqual({
          path,
          kind,
          status: 403,
        })
      }
    }
  })

  it.each([
    ['pending', 'teacher', '00000000-0000-4000-8000-000000000002'],
    ['active', 'teacher', '00000000-0000-4000-8000-000000000002'],
    ['active', 'student', '00000000-0000-4000-8000-000000000003'],
  ] as const)(
    'denies %s %s in organization %s access to demo records',
    async (status, role, organizationId) => {
      const state: AdminDirectoryState = {
        version: 1,
        organizations: [
          {
            id: organizationId,
            name: 'Organización de prueba',
            taxId: '11111111A',
          },
        ],
        people: [
          {
            id: '00000000-0000-4000-8000-000000000001',
            organizationId,
            identificationDocument: '11111111A',
            email: 'profesor@atempo.test',
            firstName: 'Invited',
            lastName: 'Teacher',
            birthDate: null,
            phone: null,
            invitationStatus: status,
            roles: [role],
          },
        ],
        courses: [],
        enrollments: [],
        planningCourses: [],
        sessions: [],
      }
      const sdk = createSdk({
        adminState: {
          read: async () => ok({ revision: 1, state }),
          save: async () => ok(true),
        },
      })
      const moduleRef = await Test.createTestingModule({
        imports: [MockApiModule],
      })
        .overrideProvider(ATEMPO_SDK)
        .useValue(sdk)
        .overrideProvider(AuthService)
        .useValue({
          requireEmailOwnership: async () => 'profesor@atempo.test',
          getDirectoryEmail: async () => 'profesor@atempo.test',
        })
        .compile()
      const persistentApp =
        moduleRef.createNestApplication<INestApplication<App>>()
      configureApp(persistentApp)
      await persistentApp.init()
      try {
        const validTeacher = status === 'active' && role === 'teacher'
        const listed = await request(persistentApp.getHttpServer())
          .get(`/sessions?date=${today}`)
          .set(auth)
          .expect(validTeacher ? 200 : 403)
        if (validTeacher) expect(listed.body).toEqual([])
        await request(persistentApp.getHttpServer())
          .post('/sessions/00000000-0000-4000-8000-000000000003/open')
          .set('Cookie', 'atempo_access=teacher-token')
          .set('Origin', 'http://localhost:5191')
          .send({})
          .expect(validTeacher ? 404 : 403)
      } finally {
        await persistentApp.close()
      }
    },
  )

  it('GET /sessions lists the sample session of today', async () => {
    const response = await request(app.getHttpServer())
      .get(`/sessions?date=${today}`)
      .set(auth)
      .expect(200)
    expect(response.body).toHaveLength(1)
    expect(response.body[0]).toMatchObject({
      id: sessionId,
      courseId: 'course-ai-engineering',
      state: 'scheduled',
      lateMinutes: 10,
    })
  })

  it('GET /sessions rejects a malformed date with VALIDATION_FAILED', async () => {
    const response = await request(app.getHttpServer())
      .get('/sessions?date=23-11-2026')
      .set(auth)
      .expect(400)
    expect(response.body).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      code: 'VALIDATION_FAILED',
      message: 'La petición no es válida.',
      details: [
        { field: 'date', message: 'La fecha tiene que ser AAAA-MM-DD.' },
      ],
    })
  })

  it('GET /sessions/:sessionId answers 404 SESSION_NOT_FOUND', async () => {
    const response = await request(app.getHttpServer())
      .get('/sessions/session-unknown')
      .set(auth)
      .expect(404)
    expect(response.body.code).toBe('SESSION_NOT_FOUND')
  })

  it('opens, serves a code, corrects and closes a session', async () => {
    const server = app.getHttpServer()

    const opened = await request(server)
      .post(`/sessions/${sessionId}/open`)
      .set(auth)
      .expect(200)
    expect(opened.body.state).toBe('open')

    const attendances = await request(server)
      .get(`/sessions/${sessionId}/attendances`)
      .set(auth)
      .expect(200)
    expect(attendances.body).toHaveLength(16)
    expect(
      attendances.body.every(
        (record: { status: string }) => record.status === 'pending',
      ),
    ).toBe(true)

    const code = await request(server)
      .get(`/sessions/${sessionId}/check-in-code`)
      .set(auth)
      .expect(200)
    expect(code.body.code).toMatch(/^\d{6}$/)

    const corrected = await request(server)
      .put(`/sessions/${sessionId}/attendances/${studentId}`)
      .set(auth)
      .send({
        status: 'late',
        reason: 'Llegó tarde',
        checkedInAt: `${today}T09:20:00+01:00`,
      })
      .expect(200)
    expect(corrected.body).toMatchObject({
      studentId,
      status: 'late',
      checkedInAt: `${today}T09:20:00+01:00`,
      updatedBy: 'teacher-ventura-rodriguez',
      reason: 'Llegó tarde',
    })

    const reopened = await request(server)
      .post(`/sessions/${sessionId}/open`)
      .set(auth)
      .expect(409)
    expect(reopened.body.code).toBe('SESSION_NOT_SCHEDULED')

    const closed = await request(server)
      .post(`/sessions/${sessionId}/close`)
      .set(auth)
      .expect(200)
    expect(closed.body.state).toBe('closed')

    const final = await request(server)
      .get(`/sessions/${sessionId}/attendances`)
      .set(auth)
      .expect(200)
    const marks = Object.fromEntries(
      final.body.map((record: { studentId: string; status: string }) => [
        record.studentId,
        record.status,
      ]),
    )
    expect(marks[studentId]).toBe('late')
    expect(marks['student-diego-molero']).toBe('absent')
  })

  it('PUT attendances saves a correction without a reason', async () => {
    const server = app.getHttpServer()
    await request(server)
      .post(`/sessions/${sessionId}/open`)
      .set(auth)
      .expect(200)

    const withoutReason = await request(server)
      .put(`/sessions/${sessionId}/attendances/${studentId}`)
      .set(auth)
      .send({ status: 'present' })
      .expect(200)
    expect(withoutReason.body).toMatchObject({
      status: 'present',
      reason: null,
    })

    const blankReason = await request(server)
      .put(`/sessions/${sessionId}/attendances/${studentId}`)
      .set(auth)
      .send({ status: 'absent', reason: '  ' })
      .expect(200)
    expect(blankReason.body).toMatchObject({ status: 'absent', reason: null })

    const nullReason = await request(server)
      .put(`/sessions/${sessionId}/attendances/${studentId}`)
      .set(auth)
      .send({ status: 'late', reason: null })
      .expect(200)
    expect(nullReason.body).toMatchObject({ status: 'late', reason: null })
  })

  it('PUT attendances rejects a reason that is not text', async () => {
    const response = await request(app.getHttpServer())
      .put(`/sessions/${sessionId}/attendances/${studentId}`)
      .set(auth)
      .send({ status: 'present', reason: 42 })
      .expect(400)
    expect(response.body.code).toBe('VALIDATION_FAILED')
    expect(response.body.details).toEqual([
      { field: 'reason', message: 'El motivo tiene que ser texto.' },
    ])
  })

  it('PUT attendances answers 409 SESSION_NOT_EDITABLE before opening', async () => {
    const response = await request(app.getHttpServer())
      .put(`/sessions/${sessionId}/attendances/${studentId}`)
      .set(auth)
      .send({ status: 'present', reason: 'Prueba' })
      .expect(409)
    expect(response.body.code).toBe('SESSION_NOT_EDITABLE')
  })

  it('answers 401 UNAUTHENTICATED without a Bearer token', async () => {
    const server = app.getHttpServer()
    const missing = await request(server)
      .get(`/sessions?date=${today}`)
      .expect(401)
    expect(missing.body).toEqual({
      statusCode: 401,
      error: 'Unauthorized',
      code: 'UNAUTHENTICATED',
      message: 'La sesión no es válida o ha caducado.',
    })
    await request(server)
      .post(`/sessions/${sessionId}/open`)
      .set({ Authorization: 'Bearer ' })
      .expect(401)
    await request(server)
      .get('/courses/course-ai-engineering/students')
      .set({ Authorization: 'Basic abc' })
      .expect(401)
  })

  it('GET /courses/:courseId/students lists the enrolled students', async () => {
    const response = await request(app.getHttpServer())
      .get('/courses/course-ai-engineering/students')
      .set(auth)
      .expect(200)
    expect(response.body).toHaveLength(16)
    expect(response.body[0]).toEqual({
      studentId: 'student-ada-lopez',
      name: 'Ada López',
      email: 'ada.lopez@clase.test',
    })
  })
  describe('POST /check-ins', () => {
    // 09:05 y 09:30 en Madrid del mismo día: antes y después de 09:00 + 10 minutos.
    const onTime = Date.parse('2026-11-30T08:05:00Z')
    const late = Date.parse('2026-11-30T08:30:00Z')
    const session = 'session-2026-11-30'
    const ada = { Authorization: 'Bearer ada-token' }

    async function openAt(now: number): Promise<void> {
      jest.spyOn(Date, 'now').mockReturnValue(now)
      await request(app.getHttpServer())
        .post(`/sessions/${session}/open`)
        .set(auth)
        .expect(200)
    }

    it('registers the student as present with the code of the QR', async () => {
      await openAt(onTime)
      const code = await request(app.getHttpServer())
        .get(`/sessions/${session}/check-in-code`)
        .set(auth)
        .expect(200)
      expect(code.body.code).toBe(codeForPeriod(codePeriodOf(onTime)))

      const response = await request(app.getHttpServer())
        .post('/check-ins')
        .set(ada)
        .send({ code: code.body.code })
        .expect(201)
      expect(response.body).toMatchObject({
        studentId: 'student-ada-lopez',
        name: 'Ada López',
        status: 'present',
        checkedInAt: new Date(onTime).toISOString(),
        updatedBy: 'student-ada-lopez',
      })

      const attendances = await request(app.getHttpServer())
        .get(`/sessions/${session}/attendances`)
        .set(auth)
        .expect(200)
      expect(
        attendances.body.find(
          (record: { studentId: string }) =>
            record.studentId === 'student-ada-lopez',
        ).status,
      ).toBe('present')
    })

    it('marks late after the start plus lateMinutes and answers 200 to a repeat', async () => {
      await openAt(late)
      const code = codeForPeriod(codePeriodOf(late))
      const first = await request(app.getHttpServer())
        .post('/check-ins')
        .set(ada)
        .send({ code })
        .expect(201)
      expect(first.body.status).toBe('late')

      jest.spyOn(Date, 'now').mockReturnValue(late + 20_000)
      const repeat = await request(app.getHttpServer())
        .post('/check-ins')
        .set(ada)
        .send({ code: codeForPeriod(codePeriodOf(late + 20_000)) })
        .expect(200)
      expect(repeat.body).toEqual(first.body)
    })

    it('accepts the previous code and rejects an older one as expired', async () => {
      await openAt(onTime)
      const scanned = codeForPeriod(codePeriodOf(onTime))
      jest.spyOn(Date, 'now').mockReturnValue(onTime + 30_000)
      await request(app.getHttpServer())
        .post('/check-ins')
        .set({ Authorization: 'Bearer test-token' })
        .send({ code: scanned })
        .expect(201)

      jest.spyOn(Date, 'now').mockReturnValue(onTime + 90_000)
      const expired = await request(app.getHttpServer())
        .post('/check-ins')
        .set(ada)
        .send({ code: scanned })
        .expect(400)
      expect(expired.body.code).toBe('CHECK_IN_CODE_EXPIRED')
    })

    it('answers CHECK_IN_CODE_INVALID without an open session or with another code', async () => {
      jest.spyOn(Date, 'now').mockReturnValue(onTime)
      const closed = await request(app.getHttpServer())
        .post('/check-ins')
        .set(ada)
        .send({ code: codeForPeriod(codePeriodOf(onTime)) })
        .expect(400)
      expect(closed.body.code).toBe('CHECK_IN_CODE_INVALID')

      await openAt(onTime)
      const other = await request(app.getHttpServer())
        .post('/check-ins')
        .set(ada)
        .send({ code: codeForPeriod(codePeriodOf(onTime) + 5) })
        .expect(400)
      expect(other.body.code).toBe('CHECK_IN_CODE_INVALID')
    })

    it('denies someone outside the demo class', async () => {
      await openAt(onTime)
      const response = await request(app.getHttpServer())
        .post('/check-ins')
        .set({ Authorization: 'Bearer outsider-token' })
        .send({ code: codeForPeriod(codePeriodOf(onTime)) })
        .expect(403)
      expect(response.body.code).toBe('ATTENDANCE_SCOPE_UNAVAILABLE')
    })

    it('accepts the web cookie only from the web origin', async () => {
      await openAt(onTime)
      const code = codeForPeriod(codePeriodOf(onTime))
      await request(app.getHttpServer())
        .post('/check-ins')
        .send({ code })
        .expect(401)
      const foreign = await request(app.getHttpServer())
        .post('/check-ins')
        .set('Cookie', 'atempo_access=ada-token')
        .set('Origin', 'https://otra.example')
        .send({ code })
        .expect(403)
      expect(foreign.body.code).toBe('WEB_ORIGIN_NOT_ALLOWED')
      await request(app.getHttpServer())
        .post('/check-ins')
        .set('Cookie', 'atempo_access=ada-token')
        .set('Origin', 'http://localhost:5191')
        .send({ code })
        .expect(201)
    })

    it('rejects a code that is not 6 digits with VALIDATION_FAILED', async () => {
      const response = await request(app.getHttpServer())
        .post('/check-ins')
        .set(ada)
        .send({ code: '12ab' })
        .expect(400)
      expect(response.body.code).toBe('VALIDATION_FAILED')
    })
  })
})
