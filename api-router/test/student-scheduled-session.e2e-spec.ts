import { randomUUID } from 'node:crypto'
import { INestApplication } from '@nestjs/common'
import type { OpenAPIObject } from '@nestjs/swagger'
import { Test } from '@nestjs/testing'
import {
  type AdminDirectoryState,
  createPostgresAdminDirectoryStore,
  createSdk,
} from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { IdentityProvider } from '../src/auth/identity-provider'
import { configureApp } from '../src/configure-app'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import {
  auth0AccessToken,
  auth0Config,
  auth0JwksResponse,
  auth0JwksUrl,
  withInvalidSignature,
} from './support/auth0-token'

import { createTestTeacherSessionRepository } from './support/teacher-session-repository'

const route = '/students/me/next-scheduled-session'
const webOrigin = 'http://localhost:5191'
const madridQuery = '?time_zone=Europe%2FMadrid'
const postgresApi = 'http://api-postgresql:3001'
const directoryCredential = 'directory-fixture'
const currentInstant = Date.parse('2026-12-12T23:00:35Z')
const civilDate = '2026-12-13'
const signingKeyId = 'planning-key'
const auth0UserInfoUrl = `https://${auth0Config.AUTH0_DOMAIN}/userinfo`
const tokenExpiresAt = Math.floor(currentInstant / 1000) + 3600

function makeIdentityFixture(subject: string, email: string) {
  const token = auth0AccessToken(signingKeyId, {
    sub: subject,
    email: `  ${email.toUpperCase()}  `,
    email_verified: true,
    exp: tokenExpiresAt,
  })
  return { token, subject, email, id: randomUUID() }
}

const firstStudent = makeIdentityFixture(
  'auth0|First-Student',
  'first-student@atempo.test',
)
const secondStudent = makeIdentityFixture(
  'auth0|Second-Student',
  'second-student@atempo.test',
)
const teacher = makeIdentityFixture('auth0|Teacher', 'teacher@atempo.test')
const expiredToken = auth0AccessToken(signingKeyId, {
  sub: firstStudent.subject,
  email: firstStudent.email,
  email_verified: true,
  exp: Math.floor(Date.parse('2026-12-12T22:59:00Z') / 1000),
})
const invalidSignatureToken = withInvalidSignature(firstStudent.token)

function makePlanningState(): AdminDirectoryState {
  const organizationId = randomUUID()
  const foreignOrganizationId = randomUUID()
  const course = {
    id: randomUUID(),
    organizationId,
    name: 'Álgebra',
    teacherId: teacher.id,
    studentIds: [firstStudent.id],
    version: 1,
  }
  const laterCourse = { ...course, id: randomUUID(), name: 'Estadística' }
  const otherCourse = {
    ...course,
    id: randomUUID(),
    name: 'Historia',
    studentIds: [secondStudent.id],
  }
  const foreignCourse = {
    ...course,
    id: randomUUID(),
    organizationId: foreignOrganizationId,
    name: 'Curso de otra organización',
  }
  const session = {
    organizationId,
    courseId: course.id,
    date: civilDate,
    startsAt: '00:20',
    endsAt: '03:00',
    room: 'Aula 1',
    version: 1,
  }
  return {
    version: 2,
    organizations: [
      { id: organizationId, name: 'Academia', taxId: 'B87654321' },
      { id: foreignOrganizationId, name: 'Otra academia', taxId: 'B12345678' },
    ],
    people: [firstStudent, secondStudent, teacher].map(
      ({ email, id }, index) => ({
        id,
        organizationId,
        identificationDocument: `1234567${index}A`,
        email,
        firstName: 'Ada',
        lastName: 'López',
        birthDate: null,
        phone: null,
        invitationStatus: 'active',
        roles: id === teacher.id ? ['teacher'] : ['student'],
      }),
    ),
    courses: [],
    enrollments: [],
    planningCourseReceipts: [],
    planningCourses: [course, laterCourse, otherCourse, foreignCourse],
    sessions: [
      { ...session, id: randomUUID() },
      {
        ...session,
        id: randomUUID(),
        date: '2026-12-12',
        startsAt: '23:30',
        endsAt: '23:55',
      },
      { ...session, id: randomUUID(), startsAt: '00:00' },
      {
        ...session,
        id: randomUUID(),
        courseId: laterCourse.id,
        startsAt: '02:00',
      },
      {
        ...session,
        id: randomUUID(),
        courseId: otherCourse.id,
        startsAt: '00:05',
      },
      {
        ...session,
        id: randomUUID(),
        organizationId: foreignOrganizationId,
        courseId: foreignCourse.id,
        startsAt: '00:01',
      },
    ],
  }
}

describe('Next scheduled student session (HTTP)', () => {
  let app: INestApplication<App>
  let state: AdminDirectoryState
  let revision: number
  let originalEnvironment: NodeJS.ProcessEnv
  let fetchAuth0: jest.SpyInstance
  let verifyAccessToken: jest.SpyInstance<
    ReturnType<IdentityProvider['verifyAccessToken']>,
    Parameters<IdentityProvider['verifyAccessToken']>
  >

  const fetchDirectory = jest.fn<
    ReturnType<typeof fetch>,
    Parameters<typeof fetch>
  >()

  beforeEach(async () => {
    originalEnvironment = { ...process.env }
    Object.assign(process.env, auth0Config, { ATEMPO_WEB_ORIGIN: webOrigin })
    state = makePlanningState()
    revision = 1
    jest.spyOn(Date, 'now').mockReturnValue(currentInstant)
    fetchAuth0 = jest
      .spyOn(global, 'fetch')
      .mockImplementation(async (input) => {
        // Los tokens sin email_verified booleano piden /userinfo: sin verificar.
        if (input === auth0UserInfoUrl) {
          return Response.json({
            sub: firstStudent.subject,
            email: firstStudent.email,
            email_verified: false,
          })
        }
        expect(input).toBe(auth0JwksUrl)
        return auth0JwksResponse(signingKeyId)
      })
    fetchDirectory.mockReset().mockImplementation(async (input, init) => {
      if (init?.method === 'PATCH') {
        expect(input).toBe(`${postgresApi}/internal/admin-directory-state`)
        const command = JSON.parse(String(init.body)) as {
          revision: number
          changes: { upserts?: { sessions?: AdminDirectoryState['sessions'] } }
        }
        if (command.revision !== revision)
          return new Response(null, { status: 409 })
        for (const updated of command.changes.upserts?.sessions ?? []) {
          state.sessions = state.sessions.map((session) =>
            session.id === updated.id ? updated : session,
          )
        }
        revision += 1
        return Response.json({ revision })
      }
      expect(input).toBe(
        `${postgresApi}/internal/admin-directory-state?format=2`,
      )
      expect(init?.method ?? 'GET').toBe('GET')
      expect(new Headers(init?.headers).get('authorization')).toBe(
        `Bearer ${directoryCredential}`,
      )
      return Response.json({ revision, state })
    })
    const adminState = createPostgresAdminDirectoryStore({
      readApiUrl: () => postgresApi,
      readToken: () => directoryCredential,
      fetch: fetchDirectory,
    })
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ATEMPO_SDK)
      .useValue(
        createSdk({
          adminState,
          attendanceTimeZone: 'Europe/Madrid',
          teacherSessionRepository: createTestTeacherSessionRepository(),
        }),
      )
      .compile()
    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
    verifyAccessToken = jest.spyOn(
      app.get(IdentityProvider),
      'verifyAccessToken',
    )
  })

  afterEach(async () => {
    await app.close()
    jest.restoreAllMocks()
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnvironment)) delete process.env[key]
    }
    Object.assign(process.env, originalEnvironment)
  })

  function getNext(token = firstStudent.token, query = madridQuery) {
    return request(app.getHttpServer())
      .get(`${route}${query}`)
      .set('Authorization', `Bearer ${token}`)
  }

  it('returns a projection from the current planning revision', async () => {
    await getNext()
      .expect('Cache-Control', 'no-store')
      .expect(200, {
        session: {
          session_id: state.sessions[0].id,
          date: civilDate,
          starts_at: '00:20',
          course_name: 'Álgebra',
        },
        open_sessions: [],
      })

    const [course, ...courses] = state.planningCourses
    const [session, ...sessions] = state.sessions
    revision += 1
    state.planningCourses = [
      { ...course, name: 'Geometría', version: 2 },
      ...courses,
    ]
    state.sessions = [
      { ...session, startsAt: '00:30', version: 2 },
      ...sessions,
    ]

    await getNext()
      .expect('Cache-Control', 'no-store')
      .expect(200, {
        session: {
          session_id: state.sessions[0].id,
          date: civilDate,
          starts_at: '00:30',
          course_name: 'Geometría',
        },
        open_sessions: [],
      })
    expect(fetchDirectory).toHaveBeenCalledTimes(2)
  })

  it.each(['no enrollments', 'no future sessions'])(
    'returns session null without an upcoming class (%s)',
    async (emptyReason) => {
      if (emptyReason === 'no enrollments') {
        state.planningCourses = state.planningCourses.map((course) => ({
          ...course,
          studentIds: course.studentIds.filter((id) => id !== firstStudent.id),
        }))
      } else {
        state.sessions = state.sessions.filter(
          (session) => session.date < civilDate,
        )
      }
      await getNext()
        .expect('Cache-Control', 'no-store')
        .expect(200, { session: null, open_sessions: [] })
      expect(fetchDirectory).toHaveBeenCalledTimes(1)
    },
  )

  it('uses the server time zone across midnight for both client zones', async () => {
    const expected = {
      session: {
        session_id: state.sessions[0].id,
        date: civilDate,
        starts_at: '00:20',
        course_name: 'Álgebra',
      },
      open_sessions: [],
    }
    await getNext().expect(200, expected)
    await getNext(firstStudent.token, '?time_zone=UTC').expect(200, expected)
  })

  it('returns an authorized open class separately and retains a single receipt after closing', async () => {
    const planned = state.sessions[2]
    const sessionPath = `/sessions/${planned.id}`
    const teacherBearer = `Bearer ${teacher.token}`
    await request(app.getHttpServer())
      .post(`${sessionPath}/open`)
      .set('Authorization', teacherBearer)
      .expect(200)
    const code = await request(app.getHttpServer())
      .get(`${sessionPath}/check-in-code`)
      .set('Authorization', teacherBearer)
      .expect(200)
    await getNext().expect(200, {
      session: {
        session_id: state.sessions[0].id,
        date: civilDate,
        starts_at: '00:20',
        course_name: 'Álgebra',
      },
      open_sessions: [
        {
          session_id: planned.id,
          date: civilDate,
          starts_at: '00:00',
          course_name: 'Álgebra',
        },
      ],
    })
    await request(app.getHttpServer())
      .post('/check-ins')
      .set('Authorization', `Bearer ${secondStudent.token}`)
      .send({ code: code.body.code, session_id: planned.id })
      .expect(400)

    const attempt = {
      expected_email: firstStudent.email,
      attempt_id: randomUUID(),
      session_id: planned.id,
    }
    const checkIn = () =>
      request(app.getHttpServer())
        .post('/check-ins')
        .set('Origin', webOrigin)
        .set('Cookie', `atempo_access=${firstStudent.token}`)
        .send({ ...attempt, code: code.body.code })
    const responses = await Promise.all([checkIn(), checkIn()])
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 201])
    for (const response of responses) {
      expect(response.headers['x-atempo-checkin-session']).toBe(planned.id)
      expect(response.headers['x-atempo-checkin-date']).toBe(civilDate)
      expect(response.body.checkedInAt).toBe(
        new Date(currentInstant).toISOString(),
      )
    }
    await request(app.getHttpServer())
      .post(`${sessionPath}/close`)
      .set('Authorization', teacherBearer)
      .expect(200)
    await request(app.getHttpServer())
      .post('/check-ins/receipt')
      .set('Origin', webOrigin)
      .set('Cookie', `atempo_access=${firstStudent.token}`)
      .send(attempt)
      .expect('X-Atempo-CheckIn-Session', planned.id)
      .expect(200, {
        checkedInAt: new Date(currentInstant).toISOString(),
        updatedAt: new Date(currentInstant).toISOString(),
        status: 'present',
      })
  })

  it('authorizes by bearer and rejects identity selectors', async () => {
    await getNext().expect(200, {
      session: {
        session_id: state.sessions[0].id,
        date: civilDate,
        starts_at: '00:20',
        course_name: 'Álgebra',
      },
      open_sessions: [],
    })
    await getNext(secondStudent.token)
      .set('Cookie', `atempo_access=${firstStudent.token}`)
      .expect(200, {
        session: {
          session_id: state.sessions[4].id,
          date: civilDate,
          starts_at: '00:05',
          course_name: 'Historia',
        },
        open_sessions: [],
      })
    expect(verifyAccessToken).toHaveBeenNthCalledWith(1, firstStudent.token)
    expect(verifyAccessToken).toHaveBeenNthCalledWith(2, secondStudent.token)

    const spoofed = await getNext(
      firstStudent.token,
      `${madridQuery}&student_id=${secondStudent.id}`,
    ).expect(400)
    expect(spoofed.body.code).toBe('VALIDATION_FAILED')
    expect(fetchDirectory).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['absent', undefined],
    ['false', false],
    ['a string', 'true'],
  ])(
    'forbids a signed identity when email_verified is %s',
    async (_label, emailVerified) => {
      const token = auth0AccessToken(signingKeyId, {
        sub: firstStudent.subject,
        email: firstStudent.email,
        email_verified: emailVerified,
      })

      await getNext(token).expect(403, { code: 'FORBIDDEN' })
      expect(fetchDirectory).not.toHaveBeenCalled()

      await getNext().expect(200, {
        session: {
          session_id: state.sessions[0].id,
          date: civilDate,
          starts_at: '00:20',
          course_name: 'Álgebra',
        },
        open_sessions: [],
      })
      expect(fetchDirectory).toHaveBeenCalledTimes(1)
    },
  )

  it.each([
    ['missing', ''],
    ['invalid', '?time_zone=Europe%2FUnknown'],
    ['repeated', `${madridQuery}&time_zone=UTC`],
    ['extra query parameter', `${madridQuery}&course=any`],
  ])('rejects a malformed time zone query (%s)', async (_label, query) => {
    const { body } = await getNext(firstStudent.token, query).expect(400)
    expect(body.code).toBe('VALIDATION_FAILED')
    expect(fetchDirectory).not.toHaveBeenCalled()
  })

  it('accepts a verified web cookie and rejects a foreign origin', async () => {
    const cookie = `atempo_access=${firstStudent.token}`
    await request(app.getHttpServer())
      .get(`${route}${madridQuery}`)
      .set('Cookie', cookie)
      .set('Origin', 'https://other.example.test')
      .expect(403, { code: 'WEB_ORIGIN_NOT_ALLOWED' })
    expect(verifyAccessToken).not.toHaveBeenCalled()
    expect(fetchDirectory).not.toHaveBeenCalled()

    await request(app.getHttpServer())
      .get(`${route}${madridQuery}`)
      .set('Cookie', cookie)
      .set('Origin', webOrigin)
      .expect(200, {
        session: {
          session_id: state.sessions[0].id,
          date: civilDate,
          starts_at: '00:20',
          course_name: 'Álgebra',
        },
        open_sessions: [],
      })
  })

  it.each([
    ['missing', {}, []],
    ['malformed', { Authorization: `Basic ${firstStudent.token}` }, []],
    [
      'invalid',
      { Authorization: 'Bearer invalid-student-fixture' },
      [['invalid-student-fixture']],
    ],
    ['expired', { Authorization: `Bearer ${expiredToken}` }, [[expiredToken]]],
    [
      'with an invalid signature',
      { Authorization: `Bearer ${invalidSignatureToken}` },
      [[invalidSignatureToken]],
    ],
  ])(
    'rejects a credential that is %s',
    async (_kind, headers, verificationCalls) => {
      await request(app.getHttpServer())
        .get(`${route}${madridQuery}`)
        .set(headers)
        .expect(401, { code: 'INVALID_TOKEN' })
      expect(verifyAccessToken.mock.calls).toEqual(verificationCalls)
      expect(fetchDirectory).not.toHaveBeenCalled()
    },
  )

  it('rechecks the student role while reusing userinfo', async () => {
    fetchAuth0.mockImplementation(async (input) => {
      if (input === auth0UserInfoUrl) {
        return Response.json({
          sub: firstStudent.subject,
          email: firstStudent.email,
          email_verified: true,
        })
      }
      return auth0JwksResponse(signingKeyId)
    })
    const token = auth0AccessToken(signingKeyId, {
      sub: firstStudent.subject,
      exp: tokenExpiresAt,
    })
    await getNext(token).expect(200)
    const student = state.people.find(
      (person) => person.id === firstStudent.id,
    )!
    student.roles = []
    await getNext(token).expect(403)
    expect(
      fetchAuth0.mock.calls.filter(([input]) => input === auth0UserInfoUrl),
    ).toHaveLength(1)
  })

  it.each(['course', 'organization'])(
    'rechecks %s access while reusing userinfo',
    async (change) => {
      fetchAuth0.mockImplementation(async (input) => {
        if (input === auth0UserInfoUrl)
          return Response.json({
            sub: firstStudent.subject,
            email: firstStudent.email,
            email_verified: true,
          })
        return auth0JwksResponse(signingKeyId)
      })
      const token = auth0AccessToken(signingKeyId, {
        sub: firstStudent.subject,
        exp: tokenExpiresAt,
      })
      await getNext(token).expect(200)
      if (change === 'course') {
        state.planningCourses = state.planningCourses.map((course) => ({
          ...course,
          studentIds: course.studentIds.filter((id) => id !== firstStudent.id),
        }))
      } else {
        state.people = state.people.map((person) =>
          person.id === firstStudent.id
            ? { ...person, organizationId: state.organizations[1].id }
            : person,
        )
      }
      revision += 1
      const { body } = await getNext(token).expect(200)
      if (change === 'course') {
        expect(body.session).toBeNull()
      } else {
        expect(body.session.course_name).toBe('Curso de otra organización')
      }
      expect(
        fetchAuth0.mock.calls.filter(([input]) => input === auth0UserInfoUrl),
      ).toHaveLength(1)
    },
  )

  it('forbids an authenticated person without a student role', async () => {
    const { body } = await getNext(teacher.token).expect(403)
    expect(body.code).toBe('FORBIDDEN')
    expect(body).not.toHaveProperty('session')
  })

  it('preserves unavailable error codes (directory)', async () => {
    fetchDirectory.mockResolvedValueOnce(new Response(null, { status: 503 }))

    const { body } = await getNext().expect(503)
    expect(body.code).toBe('POSTGRES_API_UNAVAILABLE')
    expect(body).not.toHaveProperty('session')

    state.sessions = []
    await getNext()
      .expect('Cache-Control', 'no-store')
      .expect(200, { session: null, open_sessions: [] })
    expect(fetchDirectory).toHaveBeenCalledTimes(2)
  })

  it('preserves unavailable error codes (identity provider)', async () => {
    fetchAuth0.mockRejectedValueOnce(new Error('JWKS unavailable'))

    await getNext().expect(503, { code: 'AUTH_PROVIDER_UNAVAILABLE' })
    expect(fetchDirectory).not.toHaveBeenCalled()
    await getNext().expect(200, {
      session: {
        session_id: state.sessions[0].id,
        date: civilDate,
        starts_at: '00:20',
        course_name: 'Álgebra',
      },
      open_sessions: [],
    })
    expect(fetchDirectory).toHaveBeenCalledTimes(1)
  })

  it('distinguishes malformed directory data from an empty calendar', async () => {
    fetchDirectory.mockResolvedValueOnce(Response.json({ revision, state: {} }))

    const { body } = await getNext().expect(503)
    expect(body.code).toBe('POSTGRES_API_UNAVAILABLE')
    expect(body).not.toHaveProperty('session')
  })

  it('documents bearer, the IANA query, and the nullable projection in Swagger', async () => {
    const { body } = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200)
    const document = body as OpenAPIObject
    expect(document.paths[route]?.get).toMatchObject({
      security: [{ bearer: [] }],
      parameters: [
        {
          in: 'query',
          name: 'time_zone',
          required: true,
          schema: { type: 'string' },
        },
      ],
      responses: {
        '200': {
          headers: { 'Cache-Control': { schema: { enum: ['no-store'] } } },
          content: {
            'application/json': {
              schema: {
                $ref: '#/components/schemas/StudentScheduledSessionResponseDto',
              },
            },
          },
        },
        '400': expect.any(Object),
        '401': expect.any(Object),
        '403': expect.any(Object),
        '503': expect.any(Object),
      },
    })
    expect(document.components?.securitySchemes?.bearer).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    })
    expect(
      document.components?.schemas?.StudentScheduledSessionResponseDto,
    ).toMatchObject({
      type: 'object',
      required: ['session', 'open_sessions'],
      properties: {
        session: { nullable: true },
        open_sessions: { type: 'array' },
      },
    })
    expect(
      document.components?.schemas?.StudentScheduledSessionDto,
    ).toMatchObject({
      type: 'object',
      required: ['session_id', 'date', 'starts_at', 'course_name'],
      properties: {
        session_id: { type: 'string', format: 'uuid' },
        date: { type: 'string', format: 'date' },
        starts_at: { type: 'string' },
        course_name: { type: 'string' },
      },
    })
  })
})
