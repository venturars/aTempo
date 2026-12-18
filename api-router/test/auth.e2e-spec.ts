import { generateKeyPairSync, sign } from 'node:crypto'
import { INestApplication } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import {
  AppError,
  createPostgresAdminDirectoryStore,
  createSdk,
  err,
  type Sdk,
} from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import { MOCK_ATTENDANCE_SDK } from '../src/attendance/mock-roster.token'
import { configureApp } from '../src/configure-app'
import { MockApiModule } from '../src/mock-api/mock-api.module'
import { IdentityProvider } from '../src/auth/identity-provider'
import { codeForPeriod, codePeriodOf } from '../src/mock-api/sample-data'
import { createTestTeacherSessionRepository } from './support/teacher-session-repository'

const auth0Config = {
  AUTH0_DOMAIN: 'tenant.example.test',
  AUTH0_CLIENT_ID: 'test-client-id',
  AUTH0_CLIENT_SECRET: 'test-client-secret',
  AUTH0_AUDIENCE: 'https://api.example.test',
}

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
})
const signingKey = {
  ...publicKey.export({ format: 'jwk' }),
  kid: 'test-key',
  use: 'sig',
  alg: 'RS256',
}

function createAccessToken(payload: unknown, key = privateKey): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', kid: 'test-key' }),
  ).toString('base64url')
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString(
    'base64url',
  )
  const signedContent = `${header}.${encodedPayload}`
  return `${signedContent}.${sign('RSA-SHA256', Buffer.from(signedContent), key).toString('base64url')}`
}

function auth0Response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function postgresHealthUrls(fetchMock: jest.Mock): string[] {
  return fetchMock.mock.calls
    .map(([input]) => String(input))
    .filter((url) => url.includes('/health'))
}

function spyAfterAuth(app: INestApplication<App>): jest.SpyInstance {
  return jest.spyOn(app.get<Sdk>(ATEMPO_SDK), 'afterAuth')
}

describe('Authentication (e2e)', () => {
  let app: INestApplication<App>
  let fetchMock: jest.Mock
  let originalEnvironment: NodeJS.ProcessEnv

  async function startApp(rootModule = AppModule, sdk?: Sdk) {
    const builder = Test.createTestingModule({
      imports: [rootModule],
    })
    if (sdk !== undefined) {
      builder.overrideProvider(ATEMPO_SDK).useValue(sdk)
      builder.overrideProvider(MOCK_ATTENDANCE_SDK).useValue(sdk)
    }
    const moduleFixture: TestingModule = await builder.compile()
    const instance =
      moduleFixture.createNestApplication<INestApplication<App>>()
    configureApp(instance)
    await instance.init()
    return instance
  }

  beforeEach(async () => {
    originalEnvironment = { ...process.env }
    Object.assign(process.env, auth0Config)
    process.env.API_POSTGRESQL_URL = 'http://api-postgresql:3001'
    fetchMock = jest.spyOn(global, 'fetch') as unknown as jest.Mock
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/health')) {
        return auth0Response({ status: 'ok' })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    app = await startApp()
  })

  afterEach(async () => {
    await app.close()
    fetchMock.mockRestore()
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnvironment)) delete process.env[key]
    }
    Object.assign(process.env, originalEnvironment)
  })

  function mockJwks(userInfoWithoutEmail = false): void {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/.well-known/jwks.json')) {
        return auth0Response({ keys: [signingKey] })
      }
      if (url.includes('/health')) {
        return auth0Response({ status: 'ok' })
      }
      if (userInfoWithoutEmail && url.endsWith('/userinfo')) {
        return auth0Response({ email_verified: true })
      }
      if (url.endsWith('/oauth/revoke')) {
        return new Response(null, { status: 200 })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })
  }

  it('exige el directorio persistente para fichar y mantiene la demo aislada', async () => {
    await app.close()
    process.env.ATEMPO_ADMIN_STATE_TOKEN = 'check-in-directory-test'
    process.env.ATEMPO_WEB_ORIGIN = 'http://localhost:5191'
    const now = Date.parse('2026-11-30T08:05:00Z')
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now)
    let postgresAvailable = true
    const directory = jest.fn(() => auth0Response({}, 503))
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/.well-known/jwks.json'))
        return auth0Response({ keys: [signingKey] })
      if (url.endsWith('/internal/admin-directory-state?format=2'))
        return directory()
      if (url.endsWith('/health'))
        return auth0Response(
          { status: postgresAvailable ? 'ok' : 'error' },
          postgresAvailable ? 200 : 503,
        )
      throw new Error(`Unexpected fetch: ${url}`)
    })
    try {
      const teacherSessionRepository = createTestTeacherSessionRepository()
      const findOpenSession = jest.spyOn(
        teacherSessionRepository,
        'findFirstOpen',
      )
      app = await startApp(
        MockApiModule,
        createSdk({
          adminState: createPostgresAdminDirectoryStore({
            readApiUrl: () => process.env.API_POSTGRESQL_URL,
            readToken: () => process.env.ATEMPO_ADMIN_STATE_TOKEN,
          }),
          teacherSessionRepository,
        }),
      )
      const claims = {
        iss: 'https://tenant.example.test/',
        aud: auth0Config.AUTH0_AUDIENCE,
        email_verified: true,
        exp: Math.floor(now / 1000) + 300,
        sub: 'auth0|test-student',
        email: '  ADA.LOPEZ@CLASE.TEST ',
      }
      const token = createAccessToken(claims)
      const cookie = `atempo_access=${token}`
      const unverifiedToken = createAccessToken({
        ...claims,
        email_verified: false,
      })
      const unverifiedCookie = `atempo_access=${unverifiedToken}`
      const adminToken = createAccessToken({
        ...claims,
        sub: 'auth0|test-admin',
        email: 'profesor@atempo.test',
      })
      const adminCookie = `atempo_access=${adminToken}`
      const origin = 'http://localhost:5191'
      let api = request(app.getHttpServer())
      await api
        .post('/auth/check-in-session')
        .set('Cookie', unverifiedCookie)
        .set('Origin', origin)
        .expect(403)
        .expect(({ body }) => expect(body.code).toBe('FORBIDDEN'))
      await api
        .post('/check-ins')
        .set('Authorization', `Bearer ${unverifiedToken}`)
        .send({ code: codeForPeriod(codePeriodOf(now)) })
        .expect(403)
        .expect(({ body }) => expect(body.code).toBe('FORBIDDEN'))
      expect(directory).not.toHaveBeenCalled()

      await api
        .get('/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(503)
        .expect(({ body }) =>
          expect(body.code).toBe('POSTGRES_API_UNAVAILABLE'),
        )
      await api
        .get('/auth/me')
        .set('Cookie', cookie)
        .expect(503)
        .expect(({ body }) =>
          expect(body.code).toBe('POSTGRES_API_UNAVAILABLE'),
        )
      expect(directory).toHaveBeenCalledTimes(2)

      await api
        .post('/auth/check-in-session')
        .set('Cookie', cookie)
        .set('Origin', origin)
        .expect('Cache-Control', 'no-store')
        .expect(503)
        .expect(({ body }) =>
          expect(body.code).toBe('POSTGRES_API_UNAVAILABLE'),
        )
      await api
        .post('/check-ins')
        .set('Authorization', `Bearer ${token}`)
        .send({ code: codeForPeriod(codePeriodOf(now)) })
        .expect(503)
      expect(findOpenSession).not.toHaveBeenCalled()

      await app.close()
      app = await startApp(
        MockApiModule,
        createSdk({ teacherSessionRepository }),
      )
      api = request(app.getHttpServer())
      directory.mockClear()

      directory.mockImplementation(() =>
        auth0Response({ revision: 0, state: null }),
      )

      await api
        .post('/auth/check-in-session')
        .set('Cookie', unverifiedCookie)
        .set('Origin', origin)
        .expect(403)
        .expect(({ body }) => expect(body.code).toBe('FORBIDDEN'))
      directory.mockImplementation(() =>
        auth0Response({ revision: 0, state: null }),
      )

      await api
        .post('/auth/check-in-session')
        .set('Cookie', cookie)
        .set('Origin', origin)
        .expect('Cache-Control', 'no-store')
        .expect(200, {
          email: 'ada.lopez@clase.test',
          profile: 'student',
          person: null,
          demoStudent: true,
        })
      for (const foreignOrigin of ['https://other.example.test', null]) {
        const check = api.post('/auth/check-in-session').set('Cookie', cookie)
        if (foreignOrigin !== null) check.set('Origin', foreignOrigin)
        await check
          .expect(403)
          .expect(({ body }) =>
            expect(body.code).toBe('WEB_ORIGIN_NOT_ALLOWED'),
          )
      }
      await api
        .post('/auth/check-in-session')
        .set('Origin', origin)
        .set('Authorization', `Bearer ${token}`)
        .expect(401)
        .expect(({ body }) => expect(body.code).toBe('INVALID_TOKEN'))
      await api
        .post('/auth/check-in-session')
        .set('Origin', origin)
        .set('Cookie', 'atempo_access=invalid')
        .expect(401)
        .expect(({ body }) => expect(body.code).toBe('INVALID_TOKEN'))
      await api
        .post('/auth/check-in-session')
        .set('Origin', origin)
        .set('Cookie', adminCookie)
        .expect(403)
        .expect(({ body }) =>
          expect(body.code).toBe('CHECK_IN_STUDENT_REQUIRED'),
        )

      await api
        .post('/sessions/session-2026-11-30/open')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200)
      const code = { code: codeForPeriod(codePeriodOf(now)) }
      const webCheckIn = { ...code, expected_email: 'ada.lopez@clase.test' }
      await api
        .post('/check-ins')
        .set('Cookie', cookie)
        .set('Origin', 'https://other.example.test')
        .send(code)
        .expect(403)
        .expect(({ body }) => expect(body.code).toBe('WEB_ORIGIN_NOT_ALLOWED'))
      await api
        .post('/check-ins')
        .set('Authorization', `Bearer ${token}`)
        .set('Origin', origin)
        .send(webCheckIn)
        .expect(401)
      await api
        .post('/check-ins')
        .set('Cookie', cookie)
        .set('Origin', origin)
        .send({ ...webCheckIn, expected_email: 'otra@clase.test' })
        .expect(409)
        .expect(({ body }) =>
          expect(body.code).toBe('CHECK_IN_SESSION_CHANGED'),
        )
      await api
        .post('/check-ins')
        .set('Cookie', adminCookie)
        .set('Origin', origin)
        .send(webCheckIn)
        .expect(403)
        .expect(({ body }) =>
          expect(body.code).toBe('ATTENDANCE_SCOPE_UNAVAILABLE'),
        )
      await api
        .post('/check-ins')
        .set('Authorization', 'Bearer invalid')
        .send(code)
        .expect(401)
        .expect(({ body }) => expect(body.code).toBe('INVALID_TOKEN'))
      const invalidEmailToken = createAccessToken({
        ...claims,
        email: 'sin-correo-valido',
      })
      await api
        .post('/check-ins')
        .set('Authorization', `Bearer ${invalidEmailToken}`)
        .send(code)
        .expect(403)
        .expect(({ body }) =>
          expect(body.code).toBe('ATTENDANCE_SCOPE_UNAVAILABLE'),
        )
      postgresAvailable = false
      await api
        .post('/auth/check-in-session')
        .set('Cookie', cookie)
        .set('Origin', origin)
        .expect(503)
        .expect(({ body }) =>
          expect(body.code).toBe('POSTGRES_API_UNAVAILABLE'),
        )
      await api
        .post('/check-ins')
        .set('Authorization', `Bearer ${token}`)
        .send(code)
        .expect(503)
        .expect(({ body }) =>
          expect(body.code).toBe('POSTGRES_API_UNAVAILABLE'),
        )
      expect(findOpenSession).not.toHaveBeenCalled()
      postgresAvailable = true
      findOpenSession.mockResolvedValueOnce(
        err(new AppError('PERSISTENCE', 'Attendance is unavailable')),
      )
      await api
        .post('/check-ins')
        .set('Authorization', `Bearer ${token}`)
        .send(code)
        .expect(503)
        .expect(({ body }) => expect(body.code).toBe('SERVICE_UNAVAILABLE'))

      const receiptRequest = {
        expected_email: webCheckIn.expected_email,
        attempt_id: '76008e42-74ab-4e4a-9afa-4cc9d32f9820',
      }
      const first = await api
        .post('/check-ins')
        .set('Cookie', cookie)
        .set('Origin', origin)
        .send({ ...webCheckIn, ...receiptRequest })
        .expect(201)
      expect(first.body).toEqual({
        studentId: 'student-ada-lopez',
        name: 'Ada López',
        status: 'present',
        checkedInAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
        updatedBy: 'student-ada-lopez',
        reason: null,
      })
      await api
        .post('/check-ins')
        .set('Cookie', cookie)
        .set('Origin', origin)
        .send(webCheckIn)
        .expect(200, first.body)
      await api
        .post('/check-ins')
        .set('Cookie', cookie)
        .set('Origin', origin)
        .send(code)
        .expect(200, first.body)
      await api
        .post('/check-ins')
        .set('Authorization', `Bearer ${token}`)
        .send(code)
        .expect(200, first.body)
      const receipt = () => api.post('/check-ins/receipt')
      await receipt()
        .set('Authorization', `Bearer ${token}`)
        .set('Origin', origin)
        .send(receiptRequest)
        .expect(401)
      await receipt()
        .set('Cookie', cookie)
        .set('Origin', 'https://other.example.test')
        .send(receiptRequest)
        .expect(403)
      await receipt()
        .set('Cookie', 'atempo_access=invalid')
        .set('Origin', origin)
        .send(receiptRequest)
        .expect(401)
      await receipt()
        .set('Cookie', adminCookie)
        .set('Origin', origin)
        .send(receiptRequest)
        .expect(403)
      await receipt()
        .set('Cookie', cookie)
        .set('Origin', origin)
        .send({ ...receiptRequest, expected_email: 'otro@clase.test' })
        .expect(409)
      await receipt()
        .set('Cookie', cookie)
        .set('Origin', origin)
        .send(receiptRequest)
        .expect(200)
        .expect('Cache-Control', 'no-store')
        .expect({
          status: first.body.status,
          checkedInAt: first.body.checkedInAt,
          updatedAt: first.body.updatedAt,
        })

      const roster = '/sessions/session-2026-11-30/attendances'
      const reason = 'Corrección de prueba'
      const teacher = { Authorization: `Bearer ${adminToken}` }
      clock.mockReturnValue(now + 1000)
      const correction = await api
        .put(`${roster}/student-ada-lopez`)
        .set(teacher)
        .send({ status: 'absent', reason })
        .expect(200)
      const publicRecord = {
        studentId: first.body.studentId,
        name: first.body.name,
        status: 'absent',
        checkedInAt: null,
        updatedAt: new Date(now + 1000).toISOString(),
        updatedBy: null,
        reason: null,
      }
      const teacherRecord = {
        ...publicRecord,
        updatedBy: 'teacher-ventura-rodriguez',
        reason,
      }
      expect(correction.body).toEqual(teacherRecord)
      for (const body of [code, webCheckIn, { ...code, ...receiptRequest }]) {
        await api
          .post('/check-ins')
          .set('Cookie', cookie)
          .set('Origin', origin)
          .send(body)
          .expect(200, publicRecord)
      }
      await api
        .post('/check-ins')
        .set('Authorization', `Bearer ${token}`)
        .send(code)
        .expect(200, publicRecord)
      const list = await api.get(roster).set(teacher).expect(200)
      expect(list.body).toContainEqual(teacherRecord)
      jest
        .spyOn(teacherSessionRepository, 'findCheckInReceipt')
        .mockResolvedValueOnce(
          err(new AppError('PERSISTENCE', 'SQLite unavailable')),
        )
      await receipt()
        .set('Cookie', cookie)
        .set('Origin', origin)
        .send(receiptRequest)
        .expect(503)
        .expect(({ body }) => expect(body.code).toBe('SERVICE_UNAVAILABLE'))
      expect(directory).not.toHaveBeenCalled()
    } finally {
      clock.mockRestore()
    }
  })

  it('POST /auth/login exchanges credentials and returns the Access Token', async () => {
    jest
      .spyOn(app.get(IdentityProvider), 'verifyAccessToken')
      .mockResolvedValue({
        email: 'profesor@atempo.test',
        emailVerified: true,
      })
    fetchMock.mockResolvedValueOnce(
      auth0Response({ access_token: 'issued-token', expires_in: 3600 }),
    )

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'profesor@atempo.test', password: 'test-password' })
      .expect(200)
      .expect({ accessToken: 'issued-token', expiresIn: 3600 })

    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('https://tenant.example.test/oauth/token')
    expect(JSON.parse(String(options?.body))).toMatchObject({
      grant_type: 'password',
      username: 'profesor@atempo.test',
      password: 'test-password',
      audience: auth0Config.AUTH0_AUDIENCE,
      client_secret: auth0Config.AUTH0_CLIENT_SECRET,
      scope: 'openid profile email offline_access',
    })
  })

  it('login calls afterAuth health when Auth0 succeeds', async () => {
    jest
      .spyOn(app.get(IdentityProvider), 'verifyAccessToken')
      .mockResolvedValue({
        email: 'profesor@atempo.test',
        emailVerified: true,
      })
    fetchMock.mockResolvedValueOnce(
      auth0Response({ access_token: 'issued-token', expires_in: 3600 }),
    )

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'profesor@atempo.test', password: 'test-password' })
      .expect(200)
      .expect({ accessToken: 'issued-token', expiresIn: 3600 })

    expect(postgresHealthUrls(fetchMock)).toEqual([
      'http://api-postgresql:3001/health',
    ])
  })

  it('does not resolve a person when the authenticated email is unverified', async () => {
    const afterAuth = spyAfterAuth(app)
    jest
      .spyOn(app.get(IdentityProvider), 'verifyAccessToken')
      .mockResolvedValue({
        email: 'profesor@atempo.test',
        emailVerified: false,
      })
    fetchMock.mockResolvedValueOnce(
      auth0Response({ access_token: 'issued-token', expires_in: 3600 }),
    )

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'profesor@atempo.test', password: 'test-password' })
      .expect(200)
    expect(afterAuth).not.toHaveBeenCalled()
  })

  it('uses the verified token email for person lookup, not the submitted email', async () => {
    const afterAuth = spyAfterAuth(app)
    jest
      .spyOn(app.get(IdentityProvider), 'verifyAccessToken')
      .mockResolvedValue({
        email: 'verified@atempo.test',
        emailVerified: true,
      })
    fetchMock.mockResolvedValueOnce(
      auth0Response({ access_token: 'issued-token', expires_in: 3600 }),
    )

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'entered@atempo.test', password: 'test-password' })
      .expect(200)
    expect(afterAuth).toHaveBeenCalledWith({ email: 'verified@atempo.test' })
  })

  it('POST /auth/login maps rejected credentials to 401 without exposing the provider body', async () => {
    fetchMock.mockResolvedValueOnce(
      auth0Response(
        { error: 'invalid_grant', error_description: 'private detail' },
        403,
      ),
    )

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'unknown@atempo.test', password: 'wrong-password' })
      .expect(401)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: 'INVALID_CREDENTIALS' })
        expect(JSON.stringify(body)).not.toContain('private detail')
      })
  })

  it('login 401 does not call postgres health', async () => {
    fetchMock.mockResolvedValueOnce(
      auth0Response(
        { error: 'invalid_grant', error_description: 'private detail' },
        403,
      ),
    )

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'unknown@atempo.test', password: 'wrong-password' })
      .expect(401)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: 'INVALID_CREDENTIALS' })
      })

    expect(postgresHealthUrls(fetchMock)).toEqual([])
  })

  it('login returns 503 POSTGRES_API_UNAVAILABLE', async () => {
    jest
      .spyOn(app.get(IdentityProvider), 'verifyAccessToken')
      .mockResolvedValue({
        email: 'profesor@atempo.test',
        emailVerified: true,
      })
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/oauth/token')) {
        return auth0Response({ access_token: 'issued-token', expires_in: 3600 })
      }
      if (url.includes('/health')) {
        return auth0Response({ status: 'error' }, 503)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'profesor@atempo.test', password: 'test-password' })
      .expect(503)
      .expect(({ body }) => expect(body.code).toBe('POSTGRES_API_UNAVAILABLE'))
  })

  it('POST /auth/login treats invalid Auth0 client credentials as a provider failure', async () => {
    fetchMock.mockResolvedValueOnce(
      auth0Response({ error: 'invalid_client' }, 401),
    )

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'profesor@atempo.test', password: 'test-password' })
      .expect(503)
      .expect(({ body }) => expect(body.code).toBe('AUTH_PROVIDER_UNAVAILABLE'))
  })

  it('POST /auth/login rejects a provider failure without leaking its response', async () => {
    fetchMock.mockResolvedValueOnce(
      auth0Response(
        { error: 'server_error', error_description: 'private detail' },
        500,
      ),
    )

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'profesor@atempo.test', password: 'test-password' })
      .expect(503)
      .expect(({ body }) => {
        expect(body.code).toBe('AUTH_PROVIDER_UNAVAILABLE')
        expect(JSON.stringify(body)).not.toContain('private detail')
      })
  })

  it('POST /auth/login returns 503 when Auth0 is not configured', async () => {
    delete process.env.AUTH0_CLIENT_SECRET

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'profesor@atempo.test', password: 'test-password' })
      .expect(503)
      .expect(({ body }) =>
        expect(body.code).toBe('AUTH_PROVIDER_NOT_CONFIGURED'),
      )

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('POST /auth/login returns 503 when Auth0 cannot be reached', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network unavailable'))

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'profesor@atempo.test', password: 'test-password' })
      .expect(503)
      .expect(({ body }) => expect(body.code).toBe('AUTH_PROVIDER_UNAVAILABLE'))
  })

  it('POST /auth/login returns 503 when the Auth0 request times out', async () => {
    fetchMock.mockRejectedValueOnce(
      new DOMException('request timed out', 'TimeoutError'),
    )

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'profesor@atempo.test', password: 'test-password' })
      .expect(503)
      .expect(({ body }) => expect(body.code).toBe('AUTH_PROVIDER_UNAVAILABLE'))
  })

  it('GET /auth/me validates a signed Access Token and returns normalized email', async () => {
    mockJwks()
    const token = createAccessToken({
      iss: 'https://tenant.example.test/',
      aud: auth0Config.AUTH0_AUDIENCE,
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 300,
      sub: 'auth0|test-user',
      email: '  Profesor@ATEMPO.TEST ',
    })

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect({
        email: 'profesor@atempo.test',
        person: null,
        demoAccount: true,
      })
      .expect(({ body }) => {
        expect(body).not.toHaveProperty('sub')
        expect(Object.keys(body as object).sort()).toEqual([
          'demoAccount',
          'email',
          'person',
        ])
      })
  })

  it.each([
    ['unverified email', false, false],
    ['existing pending directory person', true, true],
  ])(
    'does not mark a demo account with %s',
    async (_label, emailVerified, exists) => {
      mockJwks()
      const directory = jest
        .spyOn(app.get<Sdk>(ATEMPO_SDK), 'hasDirectoryPerson')
        .mockResolvedValue({ ok: true, value: exists })
      const token = createAccessToken({
        iss: 'https://tenant.example.test/',
        aud: auth0Config.AUTH0_AUDIENCE,
        email_verified: emailVerified,
        exp: Math.floor(Date.now() / 1000) + 300,
        sub: 'auth0|test-user',
        email: 'profesor@atempo.test',
      })
      try {
        await request(app.getHttpServer())
          .get('/auth/me')
          .set('Authorization', `Bearer ${token}`)
          .expect(200)
          .expect(({ body }) => expect(body).not.toHaveProperty('demoAccount'))
      } finally {
        directory.mockRestore()
      }
    },
  )

  it('me calls afterAuth and keeps current body', async () => {
    mockJwks()
    const afterAuth = spyAfterAuth(app)
    const token = createAccessToken({
      iss: 'https://tenant.example.test/',
      aud: auth0Config.AUTH0_AUDIENCE,
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 300,
      sub: 'auth0|test-user',
      email: '  Profesor@ATEMPO.TEST ',
    })

    try {
      await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
        .expect({
          email: 'profesor@atempo.test',
          person: null,
          demoAccount: true,
        })

      expect(afterAuth).toHaveBeenCalledWith({
        email: 'profesor@atempo.test',
      })
    } finally {
      afterAuth.mockRestore()
    }
  })

  it('me returns the person of the organization admin', async () => {
    mockJwks()
    const created = await app.get<Sdk>(ATEMPO_SDK).createOrganization({
      name: 'Neoland',
      taxId: 'B87654321',
      firstName: 'Ventura',
      lastName: 'Rodríguez',
      identificationDocument: '12345678A',
      email: 'profesor@atempo.test',
    })
    if (!created.ok) throw created.error
    const token = createAccessToken({
      iss: 'https://tenant.example.test/',
      aud: auth0Config.AUTH0_AUDIENCE,
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 300,
      sub: 'auth0|test-user',
      email: 'profesor@atempo.test',
    })

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body.person).toMatchObject({
          id: created.value.person.id,
          organization_id: created.value.organization.id,
          first_name: 'Ventura',
          roles: ['organization_admin'],
        })
      })
  })

  it('me returns null person when the email is unknown', async () => {
    mockJwks()
    const token = createAccessToken({
      iss: 'https://tenant.example.test/',
      aud: auth0Config.AUTH0_AUDIENCE,
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 300,
      sub: 'auth0|test-user',
      email: 'nadie@atempo.test',
    })

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect({ email: 'nadie@atempo.test', person: null })
  })

  it('GET /auth/me rejects a token when neither claims nor userinfo have an email', async () => {
    mockJwks(true)
    const token = createAccessToken({
      iss: 'https://tenant.example.test/',
      aud: auth0Config.AUTH0_AUDIENCE,
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 300,
      sub: 'auth0|test-user',
    })

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401)
      .expect(({ body }) => expect(body.code).toBe('INVALID_TOKEN'))
    expect(fetchMock).toHaveBeenCalledWith(
      'https://tenant.example.test/userinfo',
      expect.any(Object),
    )
  })

  it('afterAuth VALIDATION is 400 not POSTGRES_API_UNAVAILABLE', async () => {
    mockJwks()
    const afterAuth = spyAfterAuth(app)
    afterAuth.mockResolvedValue(
      err(new AppError('VALIDATION', 'El correo es obligatorio.')),
    )
    const token = createAccessToken({
      iss: 'https://tenant.example.test/',
      aud: auth0Config.AUTH0_AUDIENCE,
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 300,
      sub: 'auth0|test-user',
      email: 'profesor@atempo.test',
    })

    try {
      await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(400)
        .expect(({ body }) => {
          expect(body.code).toBe('VALIDATION')
          expect(body.code).not.toBe('POSTGRES_API_UNAVAILABLE')
        })
    } finally {
      afterAuth.mockRestore()
    }
  })

  it('me without email in claims or userinfo does not call sdk', async () => {
    mockJwks(true)
    const afterAuth = spyAfterAuth(app)
    const token = createAccessToken({
      iss: 'https://tenant.example.test/',
      aud: auth0Config.AUTH0_AUDIENCE,
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 300,
      sub: 'auth0|test-user',
    })

    try {
      await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(401)
        .expect(({ body }) => expect(body.code).toBe('INVALID_TOKEN'))

      expect(afterAuth).not.toHaveBeenCalled()
      expect(fetchMock).toHaveBeenCalledWith(
        'https://tenant.example.test/userinfo',
        expect.any(Object),
      )
    } finally {
      afterAuth.mockRestore()
    }
  })

  it('GET /auth/me rejects a missing Bearer token', async () => {
    await request(app.getHttpServer())
      .get('/auth/me')
      .expect(401)
      .expect(({ body }) => expect(body.code).toBe('INVALID_TOKEN'))

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('GET /auth/me rejects a signed token whose payload is not an object', async () => {
    const token = createAccessToken(null)

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401)
      .expect(({ body }) => expect(body.code).toBe('INVALID_TOKEN'))

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['expired', { exp: Math.floor(Date.now() / 1000) - 10 }],
    ['wrong issuer', { iss: 'https://attacker.example.test/' }],
    ['wrong audience', { aud: 'https://other-api.example.test' }],
  ])('GET /auth/me rejects a token with %s claims', async (_name, claims) => {
    mockJwks()
    const token = createAccessToken({
      iss: 'https://tenant.example.test/',
      aud: auth0Config.AUTH0_AUDIENCE,
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 300,
      sub: 'auth0|test-user',
      email: 'profesor@atempo.test',
      ...claims,
    })

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401)
  })

  it('GET /auth/me rejects a token with an invalid signature', async () => {
    mockJwks()
    const { privateKey: otherPrivateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
    })
    const token = createAccessToken(
      {
        iss: 'https://tenant.example.test/',
        aud: auth0Config.AUTH0_AUDIENCE,
        email_verified: true,
        exp: Math.floor(Date.now() / 1000) + 300,
        sub: 'auth0|test-user',
        email: 'profesor@atempo.test',
      },
      otherPrivateKey,
    )

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401)
  })

  it('POST /auth/register creates the user, logs in, and returns tokens', async () => {
    jest
      .spyOn(app.get(IdentityProvider), 'verifyAccessToken')
      .mockResolvedValue({
        email: 'nuevo@atempo.test',
        emailVerified: false,
      })
    fetchMock
      .mockResolvedValueOnce(auth0Response({ _id: '507f1f77bcf86cd799439011' }))
      .mockResolvedValueOnce(
        auth0Response({
          access_token: 'issued-token',
          refresh_token: 'issued-refresh',
          expires_in: 3600,
        }),
      )

    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'nuevo@atempo.test', password: 'SecurePass123!' })
      .expect(201)
      .expect({
        userId: 'auth0|507f1f77bcf86cd799439011',
        token: 'issued-token',
        refreshToken: 'issued-refresh',
      })

    const [signupUrl, signupOptions] = fetchMock.mock.calls[0]
    expect(signupUrl).toBe('https://tenant.example.test/dbconnections/signup')
    expect(JSON.parse(String(signupOptions?.body))).toMatchObject({
      email: 'nuevo@atempo.test',
      connection: 'Username-Password-Authentication',
    })
  })

  it('POST /auth/register returns the same rejection for ambiguous Auth0 signup errors', async () => {
    const rejectedSignUps = [
      { code: 'invalid_signup', description: 'Account record already exists' },
      {
        code: 'invalid_signup',
        name: 'PasswordStrengthError',
        description: 'Provider password policy detail',
      },
      { code: 'unknown_rejection', description: 'Internal signup detail' },
      { name: 'BadRequestError', description: 'Internal signup detail' },
    ]

    for (const rejection of rejectedSignUps) {
      fetchMock.mockResolvedValueOnce(auth0Response(rejection, 400))

      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: 'nuevo@atempo.test', password: 'SecurePass123!' })
        .expect(400, { code: 'INVALID_SIGNUP' })
    }

    expect(fetchMock).toHaveBeenCalledTimes(rejectedSignUps.length)
  })

  it.each([{}, { code: ' ' }])(
    'POST /auth/register treats Auth0 HTTP 400 without an error code as unavailable (%j)',
    async (rejection) => {
      fetchMock.mockResolvedValueOnce(auth0Response(rejection, 400))

      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: 'nuevo@atempo.test', password: 'SecurePass123!' })
        .expect(503, { code: 'AUTH_PROVIDER_UNAVAILABLE' })
    },
  )

  it('POST /auth/register maps an explicit duplicate Auth0 user to 409', async () => {
    fetchMock.mockResolvedValueOnce(
      auth0Response(
        { code: 'user_exists', description: 'Internal account detail' },
        400,
      ),
    )

    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'profesor@atempo.test', password: 'SecurePass123!' })
      .expect(409, { code: 'USER_EXISTS' })
  })

  it.each([
    { signal: 'code', rejection: { code: 'invalid_password' } },
    { signal: 'name', rejection: { name: 'PasswordStrengthError' } },
  ])(
    'POST /auth/register maps a confirmed password policy rejection by $signal to 400',
    async ({ rejection }) => {
      fetchMock.mockResolvedValueOnce(
        auth0Response(
          { ...rejection, description: 'Internal password policy detail' },
          400,
        ),
      )

      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: 'nuevo@atempo.test', password: 'weakpass' })
        .expect(400, { code: 'SIGNUP_WEAK_PASSWORD' })
    },
  )

  it('POST /auth/register reports validation fields before contacting Auth0', async () => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'invalid-email', password: 'short' })
      .expect(400)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          code: 'VALIDATION_FAILED',
          details: expect.arrayContaining([
            expect.objectContaining({ field: 'email' }),
            expect.objectContaining({ field: 'password' }),
          ]),
        })
      })

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    { status: 408, rejection: { code: 'invalid_signup' } },
    { status: 429, rejection: { code: 'invalid_password' } },
    { status: 502, rejection: { code: 'user_exists' } },
  ])(
    'POST /auth/register treats Auth0 HTTP $status as temporarily unavailable',
    async ({ status, rejection }) => {
      fetchMock.mockResolvedValueOnce(auth0Response(rejection, status))

      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: 'nuevo@atempo.test', password: 'SecurePass123!' })
        .expect(503, { code: 'AUTH_PROVIDER_UNAVAILABLE' })
    },
  )

  it('POST /auth/refresh exchanges a refresh token for a new Access Token', async () => {
    fetchMock.mockResolvedValueOnce(
      auth0Response({
        access_token: 'new-access',
        refresh_token: 'rotated-refresh',
      }),
    )

    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: 'issued-refresh' })
      .expect(200)
      .expect({ token: 'new-access', refreshToken: 'rotated-refresh' })

    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('https://tenant.example.test/oauth/token')
    expect(JSON.parse(String(options?.body))).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'issued-refresh',
    })
  })

  it('POST /auth/refresh keeps the original refresh token when Auth0 does not rotate it', async () => {
    fetchMock.mockResolvedValueOnce(
      auth0Response({ access_token: 'new-access' }),
    )

    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: 'issued-refresh' })
      .expect(200)
      .expect({ token: 'new-access', refreshToken: 'issued-refresh' })
  })

  it('POST /auth/refresh maps invalid_grant to 401', async () => {
    fetchMock.mockResolvedValueOnce(
      auth0Response(
        { error: 'invalid_grant', error_description: 'private detail' },
        403,
      ),
    )

    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: 'expired-refresh' })
      .expect(401)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: 'INVALID_REFRESH_TOKEN' })
        expect(JSON.stringify(body)).not.toContain('private detail')
      })
  })

  it('POST /auth/logout revokes the refresh token', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 }))

    await request(app.getHttpServer())
      .post('/auth/logout')
      .send({ refreshToken: 'issued-refresh' })
      .expect(200)
      .expect({ success: true })

    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('https://tenant.example.test/oauth/revoke')
    expect(JSON.parse(String(options?.body))).toMatchObject({
      token: 'issued-refresh',
      client_id: auth0Config.AUTH0_CLIENT_ID,
    })
  })

  it('POST /auth/logout maps a rejected refresh token to 401', async () => {
    fetchMock.mockResolvedValueOnce(
      auth0Response({ error: 'invalid_grant' }, 400),
    )

    await request(app.getHttpServer())
      .post('/auth/logout')
      .send({ refreshToken: 'bad-refresh' })
      .expect(401)
      .expect(({ body }) => expect(body.code).toBe('INVALID_REFRESH_TOKEN'))
  })

  it('keeps GET /health and /docs public', async () => {
    await request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({ status: 'ok' })
    await request(app.getHttpServer())
      .get('/docs')
      .expect(200)
      .expect('content-type', /html/)
  })
})
