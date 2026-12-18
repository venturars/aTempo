import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { INestApplication } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import { AppError, err, ok, type Person, type Sdk } from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { AuthModule } from '../src/auth/auth.module'
import { configureApp } from '../src/configure-app'
import { MockApiModule } from '../src/mock-api/mock-api.module'
import { OrganizationModule } from '../src/organization/organization.module'
import { createSignupRecoveryProof } from '../src/auth/auth0-signup-recovery-proof'
import { AuthService } from '../src/auth/auth.service'
import { SignupRetry } from '../src/auth/signup-retry'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'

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

function createAccessToken(payload: unknown): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', kid: 'test-key' }),
  ).toString('base64url')
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString(
    'base64url',
  )
  const signedContent = `${header}.${encodedPayload}`
  return `${signedContent}.${sign('RSA-SHA256', Buffer.from(signedContent), privateKey).toString('base64url')}`
}

function auth0Response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('Web authentication cookies (e2e)', () => {
  let app: INestApplication<App>
  let fetchMock: jest.Mock
  let originalEnvironment: NodeJS.ProcessEnv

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

    app = await startApp(true)
    const records = new Map<
      string,
      {
        emailHash: string
        lease: string
        subject: string | null
        busy: boolean
        expires: number
      }
    >()
    const retry = app.get(SignupRetry) as unknown as {
      request: (...args: unknown[]) => Promise<object>
    }
    jest
      .spyOn(retry, 'request')
      .mockImplementation(async (operation, input, subject) => {
        const { key, emailHash, lease } = input as {
          key: string
          emailHash: string
          lease: string
        }
        let row = records.get(key)
        if (row && row.expires <= Date.now()) {
          records.delete(key)
          row = undefined
        }
        if (operation === 'reserve') {
          if (!row) {
            records.set(key, {
              emailHash,
              lease,
              subject: null,
              busy: true,
              expires: Date.now() + 30 * 60 * 1000,
            })
            return { reserved: true, subject: null }
          }
          if (row.busy || !row.subject || row.emailHash !== emailHash)
            return { reserved: false }
          row.lease = lease
          row.busy = true
          return { reserved: true, subject: row.subject }
        }
        if (operation === 'confirm') {
          if (
            !row ||
            row.lease !== lease ||
            row.subject ||
            typeof subject !== 'string'
          )
            return { confirmed: false }
          row.subject = subject
          return { confirmed: true }
        }
        if (operation === 'discard') {
          const discarded =
            !!row &&
            row.busy &&
            row.lease === lease &&
            row.emailHash === emailHash &&
            !row.subject
          if (discarded) records.delete(key)
          return { discarded }
        }
        if (operation === 'release' && row?.lease === lease) row.busy = false
        return {}
      })
  })

  async function startApp(demo: boolean) {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        AuthModule,
        OrganizationModule,
        ...(demo ? [MockApiModule] : []),
      ],
    }).compile()
    const instance =
      moduleFixture.createNestApplication<INestApplication<App>>()
    configureApp(instance)
    await instance.init()
    return instance
  }

  afterEach(async () => {
    await app.close()
    fetchMock.mockRestore()
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnvironment)) delete process.env[key]
    }
    Object.assign(process.env, originalEnvironment)
  })

  function mockJwks(): void {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/.well-known/jwks.json')) {
        return auth0Response({ keys: [signingKey] })
      }
      if (url.includes('/health')) {
        return auth0Response({ status: 'ok' })
      }
      if (url.endsWith('/oauth/revoke')) {
        return new Response(null, { status: 200 })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })
  }

  function tokenClaims(
    subject: string,
    email: string,
  ): Record<string, unknown> {
    return {
      iss: 'https://tenant.example.test/',
      aud: auth0Config.AUTH0_AUDIENCE,
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 300,
      sub: subject,
      email,
    }
  }

  function mockSuccessfulLogin(
    subject = 'auth0|test-user',
    email = 'profesor@atempo.test',
  ): string {
    const accessToken = createAccessToken(tokenClaims(subject, email))
    mockJwks()
    fetchMock.mockResolvedValueOnce(
      auth0Response({
        access_token: accessToken,
        refresh_token: 'private-refresh-token',
        expires_in: 300,
      }),
    )
    return accessToken
  }

  it('rejects a demo identity without a person in persistent mode on login and refresh', async () => {
    const sdk = app.get<{ usesPersistentDirectory: boolean }>(ATEMPO_SDK)
    sdk.usesPersistentDirectory = true
    const email = 'profesor@atempo.test'
    const accessToken = mockSuccessfulLogin('auth0|test-user', email)
    await request(app.getHttpServer())
      .post('/auth/login')
      .set('Origin', 'http://localhost:5191')
      .send({ email, password: 'test-password' })
      .expect(401)

    mockJwks()
    fetchMock.mockResolvedValueOnce(
      auth0Response({
        access_token: accessToken,
        refresh_token: 'rotated-refresh-token',
        expires_in: 300,
      }),
    )
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', 'atempo_refresh=private-refresh-token')
      .send({})
      .expect(401)
  })

  it.each([
    ['profesor@atempo.test', 'admin'],
    ['ada.lopez@clase.test', 'student'],
  ] as const)(
    'POST /auth/login creates HttpOnly token cookies for %s with profile %s',
    async (email, profile) => {
      const accessToken = mockSuccessfulLogin('auth0|test-user', email)

      const response = await request(app.getHttpServer())
        .post('/auth/login')
        .set('Origin', 'http://localhost:5191')
        .send({ email, password: 'test-password' })
        .expect(200)
        .expect({
          email,
          profile,
          person: null,
          ...(profile === 'student' ? { demoStudent: true } : {}),
        })

      const setCookie = String(response.headers['set-cookie'])
      expect(setCookie).toMatch(/atempo_access=/)
      expect(setCookie).toMatch(/atempo_refresh=/)
      expect(setCookie).toMatch(/HttpOnly/i)
      expect(setCookie).toMatch(/SameSite=Lax/i)
      expect(setCookie).toMatch(/Path=\//i)
      expect(setCookie).not.toMatch(/Max-Age/i)
      expect(JSON.stringify(response.body)).not.toContain(accessToken)
      expect(JSON.stringify(response.body)).not.toContain(
        'private-refresh-token',
      )
      expect(JSON.stringify(response.body)).not.toContain('test-password')

      const [url, options] = fetchMock.mock.calls[0]
      expect(url).toBe('https://tenant.example.test/oauth/token')
      expect(JSON.parse(String(options?.body))).toMatchObject({
        grant_type: 'password',
        username: email,
        password: 'test-password',
        audience: auth0Config.AUTH0_AUDIENCE,
      })
    },
  )

  it('POST /auth/register from the web opens an admin session with HttpOnly cookies', async () => {
    const accessToken = createAccessToken(
      tokenClaims('auth0|new-admin', 'nueva@escuela.test'),
    )
    mockJwks()
    fetchMock
      .mockResolvedValueOnce(auth0Response({ _id: 'new-admin' }))
      .mockResolvedValueOnce(
        auth0Response({
          access_token: accessToken,
          refresh_token: 'new-admin-refresh-token',
          expires_in: 300,
        }),
      )

    const response = await request(app.getHttpServer())
      .post('/auth/register')
      .set('Origin', 'http://localhost:5191')
      .send({ email: 'Nueva@Escuela.test', password: 'test-password' })
      .expect(201)
      .expect({ email: 'nueva@escuela.test', profile: 'admin', person: null })

    const setCookie = String(response.headers['set-cookie'])
    expect(setCookie).toMatch(/atempo_access=/)
    expect(setCookie).toMatch(/atempo_refresh=/)
    expect(setCookie).toMatch(/HttpOnly/i)
    expect(JSON.stringify(response.body)).not.toContain(accessToken)
    expect(JSON.stringify(response.body)).not.toContain(
      'new-admin-refresh-token',
    )
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://tenant.example.test/dbconnections/signup',
    )
  })

  it('advertises signup recovery support without caching', async () => {
    const response = await request(app.getHttpServer())
      .get('/auth/signup-capabilities')
      .expect(200)
    expect(response.body).toEqual({ recoveryProof: true })
    expect(response.headers['cache-control']).toBe('no-store')
  })

  it.each(['mismatched subject', 'mismatched email', 'expired token'])(
    'web registration preserves the previous grant on %s',
    async (failure) => {
      const claims = tokenClaims(
        failure === 'mismatched subject' ? 'auth0|other' : 'auth0|new-admin',
        failure === 'mismatched email'
          ? 'other@escuela.test'
          : 'nueva@escuela.test',
      )
      if (failure === 'expired token') claims.exp = 1
      const accessToken = createAccessToken(claims)
      const revoked: string[] = []
      fetchMock.mockImplementation(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input)
          if (url.endsWith('/dbconnections/signup'))
            return auth0Response({ _id: 'new-admin' })
          if (
            url.endsWith('/oauth/token') &&
            JSON.parse(String(init?.body)).grant_type === 'refresh_token'
          ) {
            if (revoked.length)
              return auth0Response({ error: 'invalid_grant' }, 401)
            return auth0Response({
              access_token: createAccessToken(
                tokenClaims('auth0|existing', 'ada.lopez@clase.test'),
              ),
              refresh_token: 'rotated',
            })
          }
          if (url.endsWith('/oauth/token'))
            return auth0Response({
              access_token: accessToken,
              refresh_token: 'new-grant',
            })
          if (url.includes('/.well-known/jwks.json'))
            return auth0Response({ keys: [signingKey] })
          if (url.endsWith('/oauth/revoke')) {
            revoked.push(JSON.parse(String(init?.body)).token as string)
            return new Response(null, { status: 200 })
          }
          if (url.includes('/health')) return auth0Response({ status: 'ok' })
          throw new Error(`Unexpected fetch: ${url}`)
        },
      )
      const response = await request(app.getHttpServer())
        .post('/auth/register')
        .set('Origin', 'http://localhost:5191')
        .set('Cookie', 'atempo_refresh=old-grant')
        .send({ email: 'nueva@escuela.test', password: 'test-password' })
        .expect(401)
      expect(response.headers['set-cookie']).toBeUndefined()
      expect(revoked).not.toContain('new-grant')
      expect(revoked).not.toContain('old-grant')
      await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Origin', 'http://localhost:5191')
        .set('Cookie', 'atempo_refresh=old-grant')
        .send({})
        .expect(200)
    },
  )

  it('allows the same signup key after a confirmed password rejection', async () => {
    const key = randomUUID()
    const email = 'nueva@escuela.test'
    const accessToken = createAccessToken(tokenClaims('auth0|new-admin', email))
    let signups = 0
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/dbconnections/signup')) {
        signups++
        return signups === 1
          ? auth0Response({ code: 'invalid_password' }, 400)
          : auth0Response({ _id: 'new-admin' })
      }
      if (url.endsWith('/oauth/token'))
        return auth0Response({
          access_token: accessToken,
          refresh_token: 'refresh',
        })
      if (url.includes('/.well-known/jwks.json'))
        return auth0Response({ keys: [signingKey] })
      if (url.includes('/health')) return auth0Response({ status: 'ok' })
      throw new Error(`Unexpected fetch: ${url}`)
    })
    const submit = (password: string) =>
      request(app.getHttpServer())
        .post('/auth/register')
        .set('Origin', 'http://localhost:5191')
        .set('Idempotency-Key', key)
        .send({ email, password })
    await submit('weak-password').expect(400, { code: 'SIGNUP_WEAK_PASSWORD' })
    const result = await submit('corrected-password')
    expect({ status: result.status, body: result.body }).toEqual({
      status: 201,
      body: { email, profile: 'admin', person: null },
    })
    expect(signups).toBe(2)
  })

  it.each(['rate limit', 'missing configuration'])(
    'allows the same signup key after %s is resolved',
    async (failure) => {
      const key = randomUUID()
      const email = 'nueva@escuela.test'
      const accessToken = createAccessToken(
        tokenClaims('auth0|new-admin', email),
      )
      let signups = 0
      fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/dbconnections/signup')) {
          signups++
          if (failure === 'rate limit' && signups === 1)
            return auth0Response({ error: 'too_many_requests' }, 429)
          return auth0Response({ _id: 'new-admin' })
        }
        if (url.endsWith('/oauth/token'))
          return auth0Response({
            access_token: accessToken,
            refresh_token: 'refresh',
          })
        if (url.includes('/.well-known/jwks.json'))
          return auth0Response({ keys: [signingKey] })
        if (url.includes('/health')) return auth0Response({ status: 'ok' })
        throw new Error(`Unexpected fetch: ${url}`)
      })
      const submit = () =>
        request(app.getHttpServer())
          .post('/auth/register')
          .set('Origin', 'http://localhost:5191')
          .set('Idempotency-Key', key)
          .send({ email, password: 'test-password' })
      if (failure === 'missing configuration')
        delete process.env.AUTH0_CLIENT_ID
      await submit().expect(503, {
        code:
          failure === 'rate limit'
            ? 'AUTH_PROVIDER_UNAVAILABLE'
            : 'AUTH_PROVIDER_NOT_CONFIGURED',
      })
      expect(signups).toBe(failure === 'rate limit' ? 1 : 0)
      process.env.AUTH0_CLIENT_ID = auth0Config.AUTH0_CLIENT_ID
      await submit().expect(201, { email, profile: 'admin', person: null })
      expect(signups).toBe(failure === 'rate limit' ? 2 : 1)
    },
  )

  it.each([
    ['ambiguous response', 400, { code: 'invalid_signup' }],
    ['timeout response', 408, { code: 'invalid_password' }],
    ['server error', 503, { code: 'invalid_password' }],
    ['transport failure', 0, {}],
    ['malformed success response', 200, {}],
  ])('does not repeat signup after %s', async (_label, status, body) => {
    const key = randomUUID()
    let signups = 0
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/dbconnections/signup')) {
        signups++
        if (status === 0) throw new Error('network timeout')
        return auth0Response(body, status)
      }
      throw new Error('Unexpected request')
    })
    const submit = () =>
      request(app.getHttpServer())
        .post('/auth/register')
        .set('Origin', 'http://localhost:5191')
        .set('Idempotency-Key', key)
        .send({ email: 'nueva@escuela.test', password: 'test-password' })
    await submit().expect(status === 400 ? 400 : 503)
    await submit().expect(503, { code: 'SIGNUP_RETRY_UNRESOLVED' })
    expect(signups).toBe(1)
  })

  it.each([503, 408])(
    'retries registration after userinfo HTTP %i without replacing the prior session',
    async (status) => {
      const key = randomUUID()
      const claims = tokenClaims('auth0|new-admin', 'nueva@escuela.test')
      delete claims.email
      const accessToken = createAccessToken(claims)
      const revoked: string[] = []
      let signups = 0
      let userinfoCalls = 0
      fetchMock.mockImplementation(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input)
          if (url.endsWith('/dbconnections/signup')) {
            signups++
            return auth0Response({ _id: 'new-admin' })
          }
          if (
            url.endsWith('/oauth/token') &&
            JSON.parse(String(init?.body)).grant_type === 'refresh_token' &&
            revoked.length
          )
            return auth0Response({ error: 'invalid_grant' }, 401)
          if (url.endsWith('/oauth/token'))
            return auth0Response({
              access_token: accessToken,
              refresh_token: 'new-grant',
            })
          if (url.includes('/.well-known/jwks.json'))
            return auth0Response({ keys: [signingKey] })
          if (url.endsWith('/userinfo')) {
            userinfoCalls++
            return userinfoCalls === 1
              ? auth0Response({ error: 'unavailable' }, status)
              : auth0Response({
                  sub: 'auth0|new-admin',
                  email: 'nueva@escuela.test',
                  email_verified: true,
                })
          }
          if (url.endsWith('/oauth/revoke')) {
            revoked.push(JSON.parse(String(init?.body)).token as string)
            return new Response(null, { status: 200 })
          }
          if (url.includes('/health')) return auth0Response({ status: 'ok' })
          throw new Error(`Unexpected fetch: ${url}`)
        },
      )
      const submit = () =>
        request(app.getHttpServer())
          .post('/auth/register')
          .set('Origin', 'http://localhost:5191')
          .set('Cookie', 'atempo_refresh=old-grant')
          .set('Idempotency-Key', key)
          .send({ email: 'nueva@escuela.test', password: 'test-password' })
      const failed = await submit().expect(503, {
        code: 'AUTH_PROVIDER_UNAVAILABLE',
      })
      expect(failed.headers['set-cookie']).toBeUndefined()
      expect(revoked).not.toContain('new-grant')
      expect(revoked).not.toContain('old-grant')
      const retry = await submit().expect(201)
      expect(retry.headers['set-cookie']).toBeDefined()
      expect(signups).toBe(1)
    },
  )

  it('signup recovery verifies the credential token email before replacing a session', async () => {
    const key = randomUUID()
    const { createSignupRecoveryProof } =
      await import('../src/auth/auth0-signup-recovery-proof')
    const proof = createSignupRecoveryProof({
      email: 'nueva@escuela.test',
      key,
      subject: 'auth0|different',
    })
    const token = createAccessToken(
      tokenClaims('auth0|different', 'other@escuela.test'),
    )
    const revoked: string[] = []
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/oauth/token'))
          return auth0Response({
            access_token: token,
            refresh_token: 'new-grant',
          })
        if (url.includes('/.well-known/jwks.json'))
          return auth0Response({ keys: [signingKey] })
        if (url.endsWith('/oauth/revoke')) {
          revoked.push(JSON.parse(String(init?.body)).token as string)
          return new Response(null, { status: 200 })
        }
        if (url.includes('/health')) return auth0Response({ status: 'ok' })
        throw new Error(`Unexpected fetch: ${url}`)
      },
    )
    const response = await request(app.getHttpServer())
      .post('/auth/signup-recovery')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', 'atempo_refresh=old-grant')
      .set('Idempotency-Key', key)
      .set('X-Signup-Recovery-Proof', proof)
      .send({ email: 'nueva@escuela.test', password: 'test-password' })
      .expect(401)
    expect(response.headers['set-cookie']).toBeUndefined()
    expect(revoked).not.toContain('new-grant')
    expect(revoked).not.toContain('old-grant')
  })

  it('binds signup recovery to the original signup subject, email and key', async () => {
    Object.defineProperty(app.get<Sdk>(ATEMPO_SDK), 'usesPersistentDirectory', {
      value: true,
      configurable: true,
    })
    const key = randomUUID()
    let subject = 'auth0|new-admin'
    let emailVerified = false
    jest
      .spyOn(app.get<Sdk>(ATEMPO_SDK), 'afterAuth')
      .mockResolvedValue(ok({ email: 'nueva@escuela.test', person: null }))
    const revoked: string[] = []
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/dbconnections/signup'))
          return auth0Response({ _id: 'new-admin' })
        if (
          url.endsWith('/oauth/token') &&
          JSON.parse(String(init?.body)).password === 'wrong-password'
        )
          return auth0Response({ error: 'invalid_grant' }, 401)
        if (
          url.endsWith('/oauth/token') &&
          JSON.parse(String(init?.body)).grant_type === 'refresh_token' &&
          revoked.length
        )
          return auth0Response({ error: 'invalid_grant' }, 401)
        if (url.endsWith('/oauth/token'))
          return auth0Response({
            access_token: createAccessToken({
              ...tokenClaims(subject, 'nueva@escuela.test'),
              email_verified: emailVerified,
            }),
            refresh_token: 'new-grant',
          })
        if (url.includes('/.well-known/jwks.json'))
          return auth0Response({ keys: [signingKey] })
        if (url.endsWith('/oauth/revoke')) {
          revoked.push(JSON.parse(String(init?.body)).token as string)
          return new Response(null, { status: 200 })
        }
        if (url.includes('/health')) return auth0Response({ status: 'ok' })
        throw new Error(`Unexpected fetch: ${url}`)
      },
    )
    const initial = await request(app.getHttpServer())
      .post('/auth/register')
      .set('Origin', 'http://localhost:5191')
      .set('Idempotency-Key', key)
      .send({ email: 'nueva@escuela.test', password: 'test-password' })
      .expect(201)
    const proof = initial.headers['x-signup-recovery-proof'] as string
    expect(proof).toBeTruthy()
    expect(initial.headers['access-control-expose-headers']).toContain(
      'X-Signup-Recovery-Proof',
    )
    const unverified = await request(app.getHttpServer())
      .post('/auth/signup-recovery')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', 'atempo_refresh=old-grant')
      .set('Idempotency-Key', key)
      .set('X-Signup-Recovery-Proof', proof)
      .send({ email: 'nueva@escuela.test', password: 'test-password' })
      .expect(401)
    expect(unverified.headers['set-cookie']).toBeUndefined()
    emailVerified = true
    for (const kind of [
      'tampered',
      'wrong-key',
      'wrong-email',
      'wrong-subject',
    ]) {
      subject = kind === 'wrong-subject' ? 'auth0|other' : 'auth0|new-admin'
      let recovery = request(app.getHttpServer())
        .post('/auth/signup-recovery')
        .set('Origin', 'http://localhost:5191')
        .set('Cookie', 'atempo_refresh=old-grant')
        .set('Idempotency-Key', kind === 'wrong-key' ? randomUUID() : key)
      if (kind !== 'missing')
        recovery = recovery.set(
          'X-Signup-Recovery-Proof',
          kind === 'tampered' ? `${proof}x` : proof,
        )
      const response = await recovery
        .send({
          email:
            kind === 'wrong-email'
              ? 'other@escuela.test'
              : 'nueva@escuela.test',
          password: 'test-password',
        })
        .expect(401)
      expect(response.headers['set-cookie']).toBeUndefined()
      expect(revoked).not.toContain('old-grant')
    }
    subject = 'auth0|new-admin'
    const recovered = await request(app.getHttpServer())
      .post('/auth/signup-recovery')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', 'atempo_refresh=old-grant')
      .set('Idempotency-Key', key)
      .set('X-Signup-Recovery-Proof', proof)
      .send({ email: 'nueva@escuela.test', password: 'test-password' })
      .expect(200)
    expect(String(recovered.headers['set-cookie'])).toContain('atempo_access=')
    expect(revoked).not.toContain('old-grant')
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', 'atempo_refresh=new-grant')
      .send({})
      .expect(401)
    const recoveryCookie = (
      recovered.headers['set-cookie'] as unknown as string[]
    )
      .find((cookie) => cookie.startsWith('atempo_signup_recovery='))
      ?.split(';')[0]
    expect(recoveryCookie).toBeDefined()
    const cookieValue = JSON.parse(
      decodeURIComponent(recoveryCookie!.split('=')[1]!),
    ) as { proof: string; key: string }
    const cookieFor = (proofValue: string, cookieKey = key) =>
      `atempo_signup_recovery=${encodeURIComponent(JSON.stringify({ proof: proofValue, key: cookieKey }))}`
    const clock = jest
      .spyOn(Date, 'now')
      .mockReturnValue(Date.now() - 31 * 60 * 1000)
    const expiredProof = createSignupRecoveryProof({
      email: 'nueva@escuela.test',
      key,
      subject: 'auth0|new-admin',
    })
    clock.mockRestore()
    for (const recoveryProof of [undefined, expiredProof]) {
      let recovery = request(app.getHttpServer())
        .post('/auth/signup-recovery')
        .set('Origin', 'http://localhost:5191')
        .set('Idempotency-Key', key)
      if (recoveryProof)
        recovery = recovery.set('X-Signup-Recovery-Proof', recoveryProof)
      const resumed = await recovery
        .send({ email: 'nueva@escuela.test', password: 'test-password' })
        .expect(200)
      expect(String(resumed.headers['set-cookie'])).toContain('atempo_access=')
    }
    const wrongPassword = await request(app.getHttpServer())
      .post('/auth/signup-recovery')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', 'atempo_refresh=old-grant')
      .set('Idempotency-Key', key)
      .send({ email: 'nueva@escuela.test', password: 'wrong-password' })
      .expect(401)
    expect(wrongPassword.headers['set-cookie']).toBeUndefined()
    expect(revoked).not.toContain('old-grant')

    const linked = jest
      .spyOn(app.get(AuthService), 'resolveAuthenticatedUser')
      .mockResolvedValueOnce({
        email: 'nueva@escuela.test',
        person: {},
      } as never)
    const alreadyLinked = await request(app.getHttpServer())
      .post('/auth/signup-recovery')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', 'atempo_refresh=old-grant')
      .set('Idempotency-Key', key)
      .send({ email: 'nueva@escuela.test', password: 'test-password' })
      .expect(409)
    expect(alreadyLinked.body.code).toBe('SIGNUP_ALREADY_LINKED')
    expect(alreadyLinked.headers['set-cookie']).toBeUndefined()
    expect(revoked).not.toContain('old-grant')
    linked.mockRestore()
    for (const invalidCookie of [
      cookieFor(`${cookieValue.proof}x`),
      cookieFor(expiredProof),
      cookieFor(cookieValue.proof, randomUUID()),
      cookieFor(
        createSignupRecoveryProof({
          email: 'other@escuela.test',
          key,
          subject: 'auth0|new-admin',
        }),
      ),
    ]) {
      await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Origin', 'http://localhost:5191')
        .set('Cookie', `atempo_refresh=new-grant; ${invalidCookie}`)
        .send({})
        .expect(401)
    }
    subject = 'auth0|other'
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', `atempo_refresh=new-grant; ${recoveryCookie}`)
      .send({})
      .expect(401)
    subject = 'auth0|new-admin'
    const renewed = await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', `atempo_refresh=new-grant; ${recoveryCookie}`)
      .send({})
      .expect(200)
    emailVerified = true
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', `atempo_refresh=new-grant; ${recoveryCookie}`)
      .send({})
      .expect(200)
    const accessCookie = (renewed.headers['set-cookie'] as unknown as string[])
      .find((cookie) => cookie.startsWith('atempo_access='))
      ?.split(';')[0]
    expect(accessCookie).toBeDefined()
    await request(app.getHttpServer())
      .get('/organizations/00000000-0000-4000-8000-000000000000')
      .set('Cookie', accessCookie!)
      .expect(403)
  })

  it('keeps the existing refresh token usable when a web registration is rejected', async () => {
    const renewedAccessToken = createAccessToken(
      tokenClaims('auth0|existing-user', 'ada.lopez@clase.test'),
    )
    let revoked = false
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/dbconnections/signup')) {
        return auth0Response({ code: 'invalid_signup' }, 400)
      }
      if (url.endsWith('/oauth/revoke')) {
        revoked = true
        return new Response(null, { status: 200 })
      }
      if (url.endsWith('/oauth/token')) {
        if (revoked) return auth0Response({ error: 'invalid_grant' }, 401)
        return auth0Response({
          access_token: renewedAccessToken,
          refresh_token: 'rotated',
          expires_in: 300,
        })
      }
      if (url.endsWith('/.well-known/jwks.json'))
        return auth0Response({ keys: [signingKey] })
      if (url.includes('/health')) return auth0Response({ status: 'ok' })
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const cookie = 'atempo_refresh=existing-refresh-token'
    await request(app.getHttpServer())
      .post('/auth/register')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', cookie)
      .send({ email: 'nueva@escuela.test', password: 'test-password' })
      .expect(400, { code: 'INVALID_SIGNUP' })
    expect(revoked).toBe(false)
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', cookie)
      .send({})
      .expect(200)
  })

  it.each([
    ['token exchange failure', 'AUTH_PROVIDER_UNAVAILABLE'],
    ['directory lookup failure', 'POSTGRES_API_UNAVAILABLE'],
    ['successful registration', undefined],
  ] as const)(
    'completes the organization after losing the response to a %s',
    async (scenario, errorCode) => {
      const email = 'pendiente@escuela.test'
      const password = 'test-password'
      const origin = 'http://localhost:5191'
      const idempotencyKey = randomUUID()
      const userId = 'pending-admin'
      const accessToken = createAccessToken(
        tokenClaims(`auth0|${userId}`, email),
      )
      let signupRequests = 0
      let failTokenExchange = scenario === 'token exchange failure'
      if (scenario === 'directory lookup failure') {
        jest
          .spyOn(app.get<Sdk>(ATEMPO_SDK), 'afterAuth')
          .mockResolvedValueOnce(
            err(new AppError('PERSISTENCE', 'Directory unavailable')),
          )
      }

      fetchMock.mockImplementation(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const path = new URL(String(input)).pathname
          if (path === '/dbconnections/signup') {
            signupRequests += 1
            return signupRequests === 1
              ? auth0Response({ _id: userId })
              : auth0Response({ code: 'invalid_signup' }, 400)
          }
          if (path === '/oauth/token') {
            const credentials = JSON.parse(String(init?.body)) as {
              password: string
            }
            if (credentials.password !== password) {
              return auth0Response({ error: 'invalid_grant' }, 403)
            }
            if (failTokenExchange) {
              failTokenExchange = false
              return auth0Response({}, 502)
            }
            return auth0Response({
              access_token: accessToken,
              refresh_token: 'pending-admin-refresh-token',
            })
          }
          if (path === '/.well-known/jwks.json') {
            return auth0Response({ keys: [signingKey] })
          }
          if (path === '/health') {
            return auth0Response({ status: 'ok' })
          }
          throw new Error(`Unexpected fetch: ${path}`)
        },
      )

      const first = await request(app.getHttpServer())
        .post('/auth/register')
        .set('Origin', origin)
        .set('Idempotency-Key', idempotencyKey)
        .send({ email, password })
        .expect(errorCode === undefined ? 201 : 503)
      if (errorCode === undefined) {
        expect(first.body).toEqual({ email, profile: 'admin', person: null })
        expect(String(first.headers['set-cookie'])).toContain('atempo_access=')
      } else {
        expect(first.body).toEqual({ code: errorCode })
        expect(first.headers['set-cookie']).toBeUndefined()
      }

      const independent = await request(app.getHttpServer())
        .post('/auth/register')
        .set('Origin', origin)
        .set('Idempotency-Key', randomUUID())
        .send({ email, password })
        .expect(400, { code: 'INVALID_SIGNUP' })
      expect(independent.headers['set-cookie']).toBeUndefined()

      // The retry only knows the key sent before the response was lost.
      const browser = request.agent(app.getHttpServer())
      const denied = await browser
        .post('/auth/register')
        .set('Origin', origin)
        .set('Idempotency-Key', idempotencyKey)
        .send({ email, password: 'different-password' })
        .expect(401, { code: 'INVALID_CREDENTIALS' })
      expect(denied.headers['set-cookie']).toBeUndefined()

      const registered = await browser
        .post('/auth/register')
        .set('Origin', origin)
        .set('Idempotency-Key', idempotencyKey)
        .send({ email, password })
        .expect(201, { email, profile: 'admin', person: null })
      expect(signupRequests).toBe(2) // Solo el alta inicial y la solicitud independiente.
      expect(String(registered.headers['set-cookie'])).not.toContain(
        'atempo_signup_retry=',
      )

      await browser
        .post('/organizations')
        .set('Origin', origin)
        .send({
          email,
          name: 'Escuela Nueva',
          tax_id: 'B12345678',
          first_name: 'Nora',
          last_name: 'Vidal',
          identification_document: 'B12345678',
        })
        .expect(201)
      await browser
        .get('/auth/me')
        .expect(200)
        .expect(({ body }) => {
          expect(body.email).toBe(email)
          expect(body.profile).toBe('admin')
          expect(body.person.roles).toEqual(['organization_admin'])
        })
    },
  )

  it('keeps web signup attempts independent while preventing a duplicate signup for the same key', async () => {
    const firstEmail = 'primera@escuela.test'
    const secondEmail = 'segunda@escuela.test'
    const firstKey = randomUUID()
    const secondKey = randomUUID()
    let signalSignupStarted!: () => void
    const signupStarted = new Promise<void>((resolve) => {
      signalSignupStarted = resolve
    })
    let finishFirstSignup!: () => void
    const firstSignupReleased = new Promise<void>((resolve) => {
      finishFirstSignup = resolve
    })
    const signedUp: string[] = []
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input)).pathname
        if (path === '/dbconnections/signup') {
          const { email } = JSON.parse(String(init?.body)) as { email: string }
          signedUp.push(email)
          if (email === firstEmail && signedUp.length === 1) {
            signalSignupStarted()
            await firstSignupReleased
          }
          return auth0Response({ _id: email })
        }
        if (path === '/oauth/token') {
          const { username } = JSON.parse(String(init?.body)) as {
            username: string
          }
          return auth0Response({
            access_token: createAccessToken(
              tokenClaims(`auth0|${username}`, username),
            ),
            refresh_token: 'signup-refresh-token',
          })
        }
        if (path === '/.well-known/jwks.json')
          return auth0Response({ keys: [signingKey] })
        if (path === '/health') return auth0Response({ status: 'ok' })
        throw new Error(`Unexpected fetch: ${path}`)
      },
    )

    const register = (email: string, key: string) =>
      request(app.getHttpServer())
        .post('/auth/register')
        .set('Origin', 'http://localhost:5191')
        .set('Idempotency-Key', key)
        .send({ email, password: 'test-password' })

    const firstSignup = register(firstEmail, firstKey).then(
      (response) => response,
    )
    try {
      await Promise.race([signupStarted, firstSignup])
      await register(firstEmail, firstKey).expect(503, {
        code: 'SIGNUP_RETRY_UNRESOLVED',
      })
      await register(secondEmail, secondKey).expect(201, {
        email: secondEmail,
        profile: 'admin',
        person: null,
      })
    } finally {
      finishFirstSignup()
      await firstSignup
    }

    expect((await firstSignup).status).toBe(201)
    await register(firstEmail, 'invalid-key').expect(400, {
      code: 'VALIDATION',
    })
    await register(secondEmail, firstKey).expect(503, {
      code: 'SIGNUP_RETRY_UNRESOLVED',
    })
    await register(firstEmail, firstKey).expect(201, {
      email: firstEmail,
      profile: 'admin',
      person: null,
    })
    await register(secondEmail, secondKey).expect(201, {
      email: secondEmail,
      profile: 'admin',
      person: null,
    })
    expect(signedUp).toEqual([firstEmail, secondEmail])
  })

  it('expires the account confirmation after 30 minutes', async () => {
    const retry = app.get(SignupRetry)
    const email = 'pendiente@escuela.test'
    const idempotencyKey = randomUUID()
    const userId = 'auth0|pending-admin'
    const readConfirmation = () =>
      retry.register(idempotencyKey, email, ({ confirmedUserId }) =>
        Promise.resolve(confirmedUserId),
      )
    const now = Date.now()
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now)
    try {
      await retry.register(
        idempotencyKey,
        email,
        async ({ onAccountCreated }) => {
          await onAccountCreated(userId)
        },
      )
      clock.mockReturnValue(now + 30 * 60 * 1000 - 1)
      await expect(readConfirmation()).resolves.toBe(userId)
      clock.mockReturnValue(now + 30 * 60 * 1000)
      await expect(readConfirmation()).resolves.toBeUndefined()
    } finally {
      clock.mockRestore()
    }
  })

  it('POST /auth/register keeps returning tokens without an Origin, as Electron uses it', async () => {
    const accessToken = createAccessToken(
      tokenClaims('auth0|desktop-user', 'desktop@escuela.test'),
    )
    mockJwks()
    fetchMock
      .mockResolvedValueOnce(auth0Response({ _id: 'desktop-user' }))
      .mockResolvedValueOnce(
        auth0Response({
          access_token: accessToken,
          refresh_token: 'desktop-refresh-token',
          expires_in: 300,
        }),
      )

    const response = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'desktop@escuela.test', password: 'test-password' })
      .expect(201)
      .expect({
        userId: 'auth0|desktop-user',
        token: accessToken,
        refreshToken: 'desktop-refresh-token',
      })
    expect(response.headers['set-cookie']).toBeUndefined()
  })

  it('POST /auth/login opens the admin web for the admin of an organization created after the sign-up', async () => {
    const accessToken = createAccessToken(
      tokenClaims('auth0|new-admin', 'nueva@escuela.test'),
    )
    mockJwks()
    await request(app.getHttpServer())
      .post('/organizations')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Escuela Nueva',
        tax_id: 'B12345678',
        first_name: 'Nora',
        last_name: 'Vidal',
        identification_document: 'B12345678',
        email: 'nueva@escuela.test',
      })
      .expect(201)
    mockSuccessfulLogin('auth0|new-admin', 'nueva@escuela.test')

    await request(app.getHttpServer())
      .post('/auth/login')
      .set('Origin', 'http://localhost:5191')
      .send({ email: 'nueva@escuela.test', password: 'test-password' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.email).toBe('nueva@escuela.test')
        expect(body.profile).toBe('admin')
        expect(body.person.roles).toEqual(['organization_admin'])
      })
  })

  it('GET /auth/me and POST /auth/refresh keep the admin of an organization outside the demo', async () => {
    const accessToken = createAccessToken(
      tokenClaims('auth0|new-admin', 'nueva@escuela.test'),
    )
    mockJwks()
    await request(app.getHttpServer())
      .post('/organizations')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Escuela Nueva',
        tax_id: 'B12345678',
        first_name: 'Nora',
        last_name: 'Vidal',
        identification_document: 'B12345678',
        email: 'nueva@escuela.test',
      })
      .expect(201)
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', `atempo_access=${accessToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body.profile).toBe('admin')
        expect(body.person.roles).toEqual(['organization_admin'])
      })

    fetchMock.mockResolvedValueOnce(
      auth0Response({
        access_token: accessToken,
        refresh_token: 'rotated-refresh-token',
        expires_in: 300,
      }),
    )
    const refresh = await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', 'atempo_refresh=private-refresh-token')
      .send({})
      .expect(200)
    expect(webIdentityCookie(refresh.headers['set-cookie'])).toEqual({
      email: 'nueva@escuela.test',
      profile: 'admin',
    })
  })

  it('derives the connected student profile from the active directory roles', async () => {
    await app.close()
    app = await startApp(false)
    const email = 'ada.lopez@clase.test'
    const token = mockSuccessfulLogin('auth0|student', email)
    const origin = 'http://localhost:5191'
    await request(app.getHttpServer())
      .post('/auth/login')
      .set('Origin', origin)
      .send({ email, password: 'test-password' })
      .expect(401, { code: 'INVALID_CREDENTIALS' })

    const person: Person = {
      id: randomUUID(),
      organizationId: randomUUID(),
      identificationDocument: '12345678Z',
      email,
      firstName: 'Ada',
      lastName: 'López',
      birthDate: null,
      phone: null,
      roles: ['student'],
      invitationStatus: 'active',
    }
    const sdk = app.get<Sdk>(ATEMPO_SDK)
    await sdk.persons.save(person)
    mockSuccessfulLogin('auth0|student', email)
    await request(app.getHttpServer())
      .post('/auth/login')
      .set('Origin', origin)
      .send({ email, password: 'test-password' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.profile).toBe('student')
        expect(body.person.id).toBe(person.id)
      })

    await sdk.persons.save({ ...person, invitationStatus: 'pending' })
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', `atempo_access=${token}`)
      .expect(401, { code: 'WEB_PROFILE_UNAVAILABLE' })
  })

  it('POST /auth/login rejects an unknown identity without revoking a shared grant', async () => {
    const accessToken = createAccessToken(
      tokenClaims('auth0|unknown-user', 'other@atempo.test'),
    )
    mockJwks()
    fetchMock.mockResolvedValueOnce(
      auth0Response({
        access_token: accessToken,
        refresh_token: 'unauthorized-refresh-token',
        expires_in: 300,
      }),
    )

    await request(app.getHttpServer())
      .post('/auth/login')
      .set('Origin', 'http://localhost:5191')
      .send({ email: 'other@atempo.test', password: 'test-password' })
      .expect(401)
      .expect(({ body }) => {
        expect(body.code).toBe('INVALID_CREDENTIALS')
        expect(JSON.stringify(body)).not.toContain('unauthorized-refresh-token')
      })

    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).endsWith('/oauth/revoke'),
      ),
    ).toBe(false)
  })

  it('POST /auth/login maps Auth0 credential rejection to a generic 401', async () => {
    fetchMock.mockResolvedValueOnce(
      auth0Response(
        { error: 'invalid_grant', error_description: 'private detail' },
        403,
      ),
    )

    await request(app.getHttpServer())
      .post('/auth/login')
      .set('Origin', 'http://localhost:5191')
      .send({ email: 'profesor@atempo.test', password: 'wrong-password' })
      .expect(401)
      .expect(({ body }) => {
        expect(body.code).toBe('INVALID_CREDENTIALS')
        expect(JSON.stringify(body)).not.toContain('private detail')
      })
  })

  it.each([
    { endpoint: '/auth/login', failure: 401 },
    { endpoint: '/auth/register', failure: 409 },
  ])(
    'preserves the previous renewable session when $endpoint fails',
    async ({ endpoint, failure }) => {
      const token = createAccessToken(
        tokenClaims('auth0|previous', 'profesor@atempo.test'),
      )
      let revoked = false
      fetchMock.mockImplementation(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input)
          if (url.endsWith('/dbconnections/signup'))
            return auth0Response({ code: 'user_exists' }, 400)
          if (url.endsWith('/.well-known/jwks.json'))
            return auth0Response({ keys: [signingKey] })
          if (url.endsWith('/health')) return auth0Response({ status: 'ok' })
          if (url.endsWith('/oauth/revoke')) {
            revoked = true
            return new Response(null, { status: 200 })
          }
          if (url.endsWith('/oauth/token')) {
            const body = JSON.parse(String(init?.body)) as {
              grant_type: string
              refresh_token?: string
            }
            if (
              body.grant_type === 'refresh_token' &&
              body.refresh_token === 'previous-refresh-token' &&
              !revoked
            ) {
              return auth0Response({
                access_token: token,
                refresh_token: 'rotated-refresh-token',
              })
            }
            return auth0Response({ error: 'invalid_grant' }, 403)
          }
          throw new Error('Unexpected provider request')
        },
      )
      const cookie = 'atempo_refresh=previous-refresh-token'
      const failed = await request(app.getHttpServer())
        .post(endpoint)
        .set('Origin', 'http://localhost:5191')
        .set('Cookie', cookie)
        .send({ email: 'otra@atempo.test', password: 'test-password' })
        .expect(failure)
      expect(failed.headers['set-cookie']).toBeUndefined()
      expect(revoked).toBe(false)
      await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Origin', 'http://localhost:5191')
        .set('Cookie', cookie)
        .send({})
        .expect(200)
    },
  )

  it('replaces the session after registration without revoking a shared grant', async () => {
    const email = 'new-admin@atempo.test'
    const accessToken = createAccessToken(tokenClaims('auth0|new-admin', email))
    const calls: string[] = []
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/dbconnections/signup')) {
        calls.push('signup')
        return auth0Response({ _id: 'new-admin' })
      }
      if (url.endsWith('/oauth/token')) {
        calls.push('token')
        return auth0Response({
          access_token: accessToken,
          refresh_token: 'new-refresh-token',
        })
      }
      if (url.endsWith('/.well-known/jwks.json')) {
        calls.push('verify')
        return auth0Response({ keys: [signingKey] })
      }
      if (url.endsWith('/oauth/revoke')) {
        calls.push('revoke')
        return new Response(null, { status: 200 })
      }
      if (url.endsWith('/health')) return auth0Response({ status: 'ok' })
      throw new Error('Unexpected provider request')
    })
    await request(app.getHttpServer())
      .post('/auth/register')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', 'atempo_refresh=previous-refresh-token')
      .send({ email, password: 'test-password' })
      .expect(201)
    expect(calls).toEqual(['signup', 'token', 'verify'])
  })

  it('does not revoke the previous refresh when an invalid new login returns the same token', async () => {
    const accessToken = createAccessToken(
      tokenClaims('auth0|unknown', 'other@atempo.test'),
    )
    mockJwks()
    fetchMock.mockResolvedValueOnce(
      auth0Response({
        access_token: accessToken,
        refresh_token: 'same-refresh-token',
      }),
    )
    const response = await request(app.getHttpServer())
      .post('/auth/login')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', 'atempo_refresh=same-refresh-token')
      .send({ email: 'other@atempo.test', password: 'test-password' })
      .expect(401)
    expect(response.headers['set-cookie']).toBeUndefined()
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).endsWith('/oauth/revoke'),
      ),
    ).toBe(false)
  })

  it.each([
    ['matching email', 'invitee@atempo.test', 503],
    ['different email', 'other@atempo.test', 401],
  ])(
    'invitation login with %s preserves shared grants',
    async (_description, tokenEmail, status) => {
      const token = createAccessToken(tokenClaims('auth0|invitee', tokenEmail))
      fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/oauth/token'))
          return auth0Response({
            access_token: token,
            refresh_token: 'new-refresh-token',
          })
        if (url.includes('/.well-known/jwks.json'))
          return auth0Response({ keys: [signingKey] })
        if (url.endsWith('/oauth/revoke'))
          return new Response(null, { status: 200 })
        throw new Error(`Unexpected fetch: ${url}`)
      })
      const response = await request(app.getHttpServer())
        .post('/auth/invitations/login')
        .set('Origin', 'http://localhost:5191')
        .set('Cookie', 'atempo_refresh=previous-refresh-token')
        .send({
          email: 'invitee@atempo.test',
          password: 'test-password',
          token: Buffer.alloc(32, 7).toString('base64url'),
        })
        .expect(status)
      expect(response.headers['set-cookie']).toBeUndefined()
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).endsWith('/oauth/revoke'),
        ),
      ).toBe(false)
    },
  )

  it('POST /auth/login rejects a disallowed Origin before creating a session', async () => {
    process.env.ATEMPO_WEB_ORIGIN = 'https://web.example.test'

    const response = await request(app.getHttpServer())
      .post('/auth/login')
      .set('Origin', 'https://attacker.example.test')
      .send({ email: 'profesor@atempo.test', password: 'test-password' })
      .expect(403)
      .expect(({ body }) => expect(body.code).toBe('WEB_ORIGIN_NOT_ALLOWED'))

    expect(response.headers['set-cookie']).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
    await request(app.getHttpServer()).get('/auth/me').expect(401)
  })

  it('GET /auth/me derives the web profile from the verified access token', async () => {
    mockSuccessfulLogin()
    const agent = request.agent(app.getHttpServer())
    await agent
      .post('/auth/login')
      .set('Origin', 'http://localhost:5191')
      .send({ email: 'profesor@atempo.test', password: 'test-password' })
      .expect(200)

    await agent.get('/auth/me').expect(200).expect({
      email: 'profesor@atempo.test',
      profile: 'admin',
      person: null,
    })
  })

  it('GET /auth/me leaves the registered cookie intact until the organization assigns a web profile', async () => {
    const email = 'pendiente@escuela.test'
    const accessToken = createAccessToken(
      tokenClaims('auth0|pending-admin', email),
    )
    mockJwks()
    fetchMock
      .mockResolvedValueOnce(auth0Response({ _id: 'pending-admin' }))
      .mockResolvedValueOnce(
        auth0Response({
          access_token: accessToken,
          refresh_token: 'pending-admin-refresh-token',
          expires_in: 300,
        }),
      )

    const agent = request.agent(app.getHttpServer())
    await agent
      .post('/auth/register')
      .set('Origin', 'http://localhost:5191')
      .send({ email, password: 'test-password' })
      .expect(201)
    const pending = await agent
      .get('/auth/me')
      .expect(401)
      .expect(({ body }) => expect(body.code).toBe('WEB_PROFILE_UNAVAILABLE'))
    expect(pending.headers['set-cookie']).toBeUndefined()
    expect(pending.body).not.toHaveProperty('profile')

    await agent
      .get('/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200)
      .expect({ email, person: null })
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', 'atempo_access=invalid-token')
      .expect(401)
      .expect(({ body }) =>
        expect(body.code).not.toBe('WEB_PROFILE_UNAVAILABLE'),
      )

    await agent
      .post('/organizations')
      .set('Origin', 'http://localhost:5191')
      .send({
        name: 'Escuela Nueva',
        tax_id: 'B12345678',
        first_name: 'Nora',
        last_name: 'Vidal',
        identification_document: 'B12345678',
        email,
      })
      .expect(201)
    await agent
      .get('/auth/me')
      .expect(200)
      .expect(({ body }) => {
        expect(body.email).toBe(email)
        expect(body.profile).toBe('admin')
        expect(body.person.roles).toEqual(['organization_admin'])
      })
  })

  it('GET /auth/me rejects a missing or unknown access cookie', async () => {
    await request(app.getHttpServer()).get('/auth/me').expect(401)

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', 'atempo_access=unknown-token')
      .expect(401)
  })

  it('does not grant a demo session to an unverified email', async () => {
    const token = createAccessToken({
      ...tokenClaims('auth0|unverified-demo', 'ada.lopez@clase.test'),
      email_verified: false,
    })
    mockJwks()
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', `atempo_access=${token}`)
      .expect(401)
      .expect(({ body }) => expect(body.code).toBe('WEB_PROFILE_UNAVAILABLE'))
  })

  it('GET /auth/me ignores a forged atempo_identity cookie', async () => {
    const accessToken = createAccessToken(
      tokenClaims('auth0|student-user', 'ada.lopez@clase.test'),
    )
    mockJwks()
    const forgedIdentity = encodeURIComponent(
      JSON.stringify({
        email: 'profesor@atempo.test',
        profile: 'admin',
      }),
    )
    await request(app.getHttpServer())
      .get('/auth/me')
      .set(
        'Cookie',
        `atempo_access=${accessToken}; atempo_identity=${forgedIdentity}`,
      )
      .expect(200)
      .expect({
        email: 'ada.lopez@clase.test',
        profile: 'student',
        person: null,
        demoStudent: true,
      })
  })

  function webIdentityCookie(setCookie: string | string[] | undefined): {
    email: string
    profile: string
  } {
    const header = Array.isArray(setCookie)
      ? setCookie.join(';')
      : String(setCookie ?? '')
    const match = header.match(/atempo_identity=([^;,]+)/)
    expect(match).toBeDefined()
    return JSON.parse(decodeURIComponent(String(match?.[1]))) as {
      email: string
      profile: string
    }
  }

  it('POST /auth/refresh rewrites atempo_identity from the renewed access token', async () => {
    mockSuccessfulLogin('auth0|student-user', 'ada.lopez@clase.test')
    const renewedAccessToken = createAccessToken(
      tokenClaims('auth0|student-user', 'ada.lopez@clase.test'),
    )
    const agent = request.agent(app.getHttpServer())
    await agent
      .post('/auth/login')
      .set('Origin', 'http://localhost:5191')
      .send({ email: 'ada.lopez@clase.test', password: 'test-password' })
      .expect(200)

    const forgedIdentity = encodeURIComponent(
      JSON.stringify({
        email: 'profesor@atempo.test',
        profile: 'admin',
      }),
    )
    fetchMock.mockResolvedValueOnce(
      auth0Response({
        access_token: renewedAccessToken,
        refresh_token: 'rotated-refresh-token',
        expires_in: 300,
      }),
    )
    mockJwks()

    const refresh = await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Origin', 'http://localhost:5191')
      .set(
        'Cookie',
        `atempo_refresh=private-refresh-token; atempo_identity=${forgedIdentity}`,
      )
      .send({})
      .expect(200)
    expect(webIdentityCookie(refresh.headers['set-cookie'])).toEqual({
      email: 'ada.lopez@clase.test',
      profile: 'student',
    })
  })

  it('POST /auth/refresh web fails closed when postgres health is unavailable', async () => {
    const renewedAccessToken = createAccessToken(
      tokenClaims('auth0|student-user', 'ada.lopez@clase.test'),
    )
    let postgresAvailable = false
    let expectedRefresh = 'private-refresh-token'
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.includes('/health')) {
          return auth0Response(
            { status: postgresAvailable ? 'ok' : 'down' },
            postgresAvailable ? 200 : 503,
          )
        }
        if (url.endsWith('/oauth/token')) {
          const body = JSON.parse(String(init?.body)) as {
            refresh_token: string
          }
          if (body.refresh_token !== expectedRefresh)
            return auth0Response({ error: 'invalid_grant' }, 400)
          expectedRefresh =
            expectedRefresh === 'private-refresh-token'
              ? 'rotated-refresh-token'
              : 'next-refresh-token'
          return auth0Response({
            access_token: renewedAccessToken,
            refresh_token: expectedRefresh,
            expires_in: 300,
          })
        }
        if (url.includes('/.well-known/jwks.json')) {
          return auth0Response({ keys: [signingKey] })
        }
        throw new Error(`Unexpected fetch: ${url}`)
      },
    )

    const refresh = await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', 'atempo_refresh=private-refresh-token')
      .send({})
      .expect(503)
    const cookies = refresh.headers['set-cookie'] as unknown as string[]
    expect(cookies).toHaveLength(1)
    expect(cookies[0]).toContain('atempo_refresh=rotated-refresh-token')
    expect(cookies[0]).toContain('HttpOnly')
    expect(JSON.stringify(refresh.body)).not.toContain('rotated-refresh-token')
    postgresAvailable = true
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', cookies[0].split(';')[0])
      .send({})
      .expect(200)
  })

  it('POST /auth/refresh renews cookies without exposing tokens in JSON', async () => {
    const loginToken = mockSuccessfulLogin(
      'auth0|test-user',
      'ada.lopez@clase.test',
    )
    const renewedAccessToken = createAccessToken(
      tokenClaims('auth0|test-user', 'ada.lopez@clase.test'),
    )
    const agent = request.agent(app.getHttpServer())
    await agent
      .post('/auth/login')
      .set('Origin', 'http://localhost:5191')
      .send({ email: 'ada.lopez@clase.test', password: 'test-password' })
      .expect(200)

    fetchMock.mockResolvedValueOnce(
      auth0Response({
        access_token: renewedAccessToken,
        refresh_token: 'rotated-refresh-token',
        expires_in: 300,
      }),
    )

    const response = await agent
      .post('/auth/refresh')
      .set('Origin', 'http://localhost:5191')
      .send({})
      .expect(200)
    expect(JSON.stringify(response.body)).not.toContain(renewedAccessToken)
    expect(JSON.stringify(response.body)).not.toContain('private-refresh-token')
    expect(JSON.stringify(response.body)).not.toContain(loginToken)
    expect(String(response.headers['set-cookie'])).toMatch(/atempo_access=/)

    const refreshCall = fetchMock.mock.calls.find(([url, options]) => {
      if (!String(url).endsWith('/oauth/token')) return false
      return JSON.parse(String(options?.body)).grant_type === 'refresh_token'
    })
    expect(JSON.parse(String(refreshCall?.[1]?.body))).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'private-refresh-token',
    })

    mockJwks()
    await agent.get('/auth/me').expect(200).expect({
      email: 'ada.lopez@clase.test',
      profile: 'student',
      person: null,
      demoStudent: true,
    })
  })

  it('keeps the previous session when replacement login has no refresh token', async () => {
    const firstToken = createAccessToken(
      tokenClaims('auth0|student-user', 'ada.lopez@clase.test'),
    )
    const secondToken = createAccessToken(
      tokenClaims('auth0|teacher-user', 'profesor@atempo.test'),
    )
    let loginCount = 0
    const refreshRequests: string[] = []
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/oauth/token')) {
          const body = JSON.parse(String(init?.body)) as {
            grant_type: string
            refresh_token?: string
          }
          if (body.grant_type === 'refresh_token') {
            refreshRequests.push(body.refresh_token ?? '')
            return auth0Response({
              access_token: firstToken,
              refresh_token: 'previous-refresh-token',
            })
          }
          loginCount++
          return auth0Response(
            loginCount === 1
              ? {
                  access_token: firstToken,
                  refresh_token: 'previous-refresh-token',
                }
              : { access_token: secondToken },
          )
        }
        if (url.endsWith('/.well-known/jwks.json'))
          return auth0Response({ keys: [signingKey] })
        if (url.includes('/health')) return auth0Response({ status: 'ok' })
        throw new Error(`Unexpected Auth0 request: ${url}`)
      },
    )
    const agent = request.agent(app.getHttpServer())
    await agent
      .post('/auth/login')
      .set('Origin', 'http://localhost:5191')
      .send({ email: 'ada.lopez@clase.test', password: 'test-password' })
      .expect(200)
    const failed = await agent
      .post('/auth/login')
      .set('Origin', 'http://localhost:5191')
      .send({ email: 'profesor@atempo.test', password: 'test-password' })
      .expect(401)
    expect(failed.headers['set-cookie']).toBeUndefined()
    await agent
      .post('/auth/refresh')
      .set('Origin', 'http://localhost:5191')
      .send({})
      .expect(200)
    expect(refreshRequests).toEqual(['previous-refresh-token'])
    await agent.get('/auth/me').expect(200).expect({
      email: 'ada.lopez@clase.test',
      profile: 'student',
      person: null,
      demoStudent: true,
    })
  })

  it('POST /auth/login replaces the cookies without revoking the shared grant', async () => {
    const firstAccessToken = createAccessToken(
      tokenClaims('auth0|student-user', 'ada.lopez@clase.test'),
    )
    const secondAccessToken = createAccessToken(
      tokenClaims('auth0|teacher-user', 'profesor@atempo.test'),
    )
    const tokenResponses = [
      {
        access_token: firstAccessToken,
        refresh_token: 'previous-refresh-token',
        expires_in: 300,
      },
      {
        access_token: secondAccessToken,
        refresh_token: 'current-refresh-token',
        expires_in: 300,
      },
    ]
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/oauth/token')) {
        const tokenResponse = tokenResponses.shift()
        if (tokenResponse === undefined)
          throw new Error('Unexpected token request')
        return auth0Response(tokenResponse)
      }
      if (url.endsWith('/.well-known/jwks.json')) {
        return auth0Response({ keys: [signingKey] })
      }
      if (url.includes('/health')) {
        return auth0Response({ status: 'ok' })
      }
      if (url.endsWith('/oauth/revoke'))
        return new Response(null, { status: 200 })
      throw new Error(`Unexpected Auth0 request: ${url}`)
    })

    const agent = request.agent(app.getHttpServer())
    await agent
      .post('/auth/login')
      .set('Origin', 'http://localhost:5191')
      .send({ email: 'ada.lopez@clase.test', password: 'test-password' })
      .expect(200)

    await agent
      .post('/auth/login')
      .set('Origin', 'http://localhost:5191')
      .send({ email: 'profesor@atempo.test', password: 'test-password' })
      .expect(200)
      .expect({
        email: 'profesor@atempo.test',
        profile: 'admin',
        person: null,
      })

    const revokeCall = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith('/oauth/revoke'),
    )
    expect(revokeCall).toBeUndefined()
  })

  it.each(['login', 'register'] as const)(
    'keeps the previous session renewable after a failed web %s',
    async (operation) => {
      mockSuccessfulLogin('auth0|test-user', 'ada.lopez@clase.test')
      const agent = request.agent(app.getHttpServer())
      await agent
        .post('/auth/login')
        .set('Origin', 'http://localhost:5191')
        .send({ email: 'ada.lopez@clase.test', password: 'test-password' })
        .expect(200)
      fetchMock.mockClear()
      fetchMock.mockResolvedValueOnce(
        operation === 'login'
          ? auth0Response({ error: 'invalid_grant' }, 403)
          : auth0Response({ code: 'user_exists' }, 400),
      )
      const failed = await agent
        .post(`/auth/${operation}`)
        .set('Origin', 'http://localhost:5191')
        .send({ email: 'other@atempo.test', password: 'wrong-password' })
      expect(failed.status).toBe(operation === 'login' ? 401 : 409)
      expect(failed.headers['set-cookie']).toBeUndefined()
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).endsWith('/oauth/revoke'),
        ),
      ).toBe(false)
      const renewed = createAccessToken(
        tokenClaims('auth0|test-user', 'ada.lopez@clase.test'),
      )
      fetchMock.mockResolvedValueOnce(
        auth0Response({
          access_token: renewed,
          refresh_token: 'rotated-refresh-token',
          expires_in: 300,
        }),
      )
      await agent
        .post('/auth/refresh')
        .set('Origin', 'http://localhost:5191')
        .send({})
        .expect(200)
      const call = fetchMock.mock.calls.find(
        ([url, options]) =>
          String(url).endsWith('/oauth/token') &&
          JSON.parse(String(options?.body)).grant_type === 'refresh_token',
      )
      expect(JSON.parse(String(call?.[1]?.body)).refresh_token).toBe(
        'private-refresh-token',
      )
    },
  )

  it('POST /auth/logout rejects a disallowed Origin and keeps the current session', async () => {
    process.env.ATEMPO_WEB_ORIGIN = 'https://web.example.test'
    mockSuccessfulLogin('auth0|test-user', 'ada.lopez@clase.test')
    const agent = request.agent(app.getHttpServer())
    await agent
      .post('/auth/login')
      .set('Origin', 'https://web.example.test')
      .send({ email: 'ada.lopez@clase.test', password: 'test-password' })
      .expect(200)
    const callsBeforeLogout = fetchMock.mock.calls.length

    const response = await agent
      .post('/auth/logout')
      .set('Origin', 'https://attacker.example.test')
      .send({})
      .expect(403)
      .expect(({ body }) => expect(body.code).toBe('WEB_ORIGIN_NOT_ALLOWED'))

    expect(response.headers['set-cookie']).toBeUndefined()
    expect(fetchMock.mock.calls).toHaveLength(callsBeforeLogout)
    mockJwks()
    await agent.get('/auth/me').expect(200).expect({
      email: 'ada.lopez@clase.test',
      profile: 'student',
      person: null,
      demoStudent: true,
    })
  })

  it('POST /auth/logout clears the cookies and revokes the refresh token', async () => {
    mockSuccessfulLogin('auth0|test-user', 'ada.lopez@clase.test')
    const agent = request.agent(app.getHttpServer())
    await agent
      .post('/auth/login')
      .set('Origin', 'http://localhost:5191')
      .send({ email: 'ada.lopez@clase.test', password: 'test-password' })
      .expect(200)

    const logout = await agent
      .post('/auth/logout')
      .set('Origin', 'http://localhost:5191')
      .send({})
      .expect(200)
    const setCookie = String(logout.headers['set-cookie'])
    expect(setCookie).toMatch(/atempo_access=;/)
    expect(setCookie).toMatch(/HttpOnly/i)

    const [url, options] = fetchMock.mock.calls.at(-1) ?? []
    expect(url).toBe('https://tenant.example.test/oauth/revoke')
    expect(JSON.parse(String(options?.body))).toMatchObject({
      token: 'private-refresh-token',
    })
    await agent.get('/auth/me').expect(401)
  })

  it('POST /auth/logout clears the cookies when Auth0 revocation fails', async () => {
    mockSuccessfulLogin()
    const agent = request.agent(app.getHttpServer())
    await agent
      .post('/auth/login')
      .set('Origin', 'http://localhost:5191')
      .send({ email: 'profesor@atempo.test', password: 'test-password' })
      .expect(200)
    fetchMock.mockRejectedValueOnce(new Error('network unavailable'))

    await agent
      .post('/auth/logout')
      .set('Origin', 'http://localhost:5191')
      .send({})
      .expect(200)
    await agent.get('/auth/me').expect(401)
  })
})
