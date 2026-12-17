import { generateKeyPairSync, sign } from 'node:crypto'
import { INestApplication } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'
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

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  })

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

  it('POST /auth/login rejects an unknown identity and revokes its refresh token', async () => {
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

    const [revokeUrl, revokeOptions] = fetchMock.mock.calls.at(-1) ?? []
    expect(revokeUrl).toBe('https://tenant.example.test/oauth/revoke')
    expect(JSON.parse(String(revokeOptions?.body))).toMatchObject({
      token: 'unauthorized-refresh-token',
    })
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

  it('revokes the previous refresh only after a new web registration succeeds', async () => {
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
    expect(calls).toEqual(['signup', 'token', 'verify', 'revoke'])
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

  it('POST /auth/login replaces and revokes the refresh token of the previous cookies', async () => {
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
    expect(JSON.parse(String(revokeCall?.[1]?.body))).toMatchObject({
      token: 'previous-refresh-token',
    })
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
