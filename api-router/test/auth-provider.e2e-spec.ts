import { generateKeyPairSync, sign } from 'node:crypto'
import { INestApplication } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import { ok, type Sdk } from 'atempo-sdk'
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

// La misma pareja de claves publicada con el identificador que pida cada test.
function signingKey(kid: string) {
  return {
    ...publicKey.export({ format: 'jwk' }),
    kid,
    use: 'sig',
    alg: 'RS256',
  }
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

function bearerToken(kid: string): string {
  const signedContent = `${encode({ alg: 'RS256', kid })}.${encode({
    iss: `https://${auth0Config.AUTH0_DOMAIN}/`,
    aud: auth0Config.AUTH0_AUDIENCE,
    sub: 'auth0|person',
    email: 'profesor@atempo.test',
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}`
  const signature = sign('RSA-SHA256', Buffer.from(signedContent), privateKey)
  return `Bearer ${signedContent}.${signature.toString('base64url')}`
}

function jwksResponse(...kids: string[]): Response {
  return new Response(JSON.stringify({ keys: kids.map(signingKey) }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

describe('Auth0 identity provider (e2e)', () => {
  let app: INestApplication<App>
  let fetchMock: jest.SpyInstance
  let afterAuth: jest.SpyInstance
  let originalEnvironment: NodeJS.ProcessEnv

  // Cada test arranca su aplicación: la caché de claves empieza vacía.
  beforeEach(async () => {
    originalEnvironment = { ...process.env }
    Object.assign(process.env, auth0Config)
    fetchMock = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('Unexpected fetch'))

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile()
    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
    afterAuth = jest
      .spyOn(app.get<Sdk>(ATEMPO_SDK), 'afterAuth')
      .mockResolvedValue(ok({ email: 'profesor@atempo.test', person: null }))
  })

  afterEach(async () => {
    await app.close()
    jest.restoreAllMocks()
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnvironment)) delete process.env[key]
    }
    Object.assign(process.env, originalEnvironment)
  })

  function getMe(kid: string) {
    return request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', bearerToken(kid))
  }

  function fetchedUrls(): string[] {
    return fetchMock.mock.calls.map(([input]) => String(input))
  }

  const jwksUrl = 'https://tenant.example.test/.well-known/jwks.json'

  it('reuses the signing keys for a second GET /auth/me', async () => {
    fetchMock.mockImplementation(async () => jwksResponse('first-key'))

    await getMe('first-key').expect(200)
    await getMe('first-key').expect(200)

    expect(fetchedUrls()).toEqual([jwksUrl])
  })

  it('fetches the JWKS again after the signing keys are 5 minutes old', async () => {
    const firstFetchTime = Date.now()
    const clock = jest.spyOn(Date, 'now').mockReturnValue(firstFetchTime)
    fetchMock.mockImplementation(async () => jwksResponse('first-key'))
    await getMe('first-key').expect(200)

    clock.mockReturnValue(firstFetchTime + 5 * 60_000 - 1)
    await getMe('first-key').expect(200)
    expect(fetchedUrls()).toEqual([jwksUrl])

    clock.mockReturnValue(firstFetchTime + 5 * 60_000)
    await getMe('first-key').expect(200)
    expect(fetchedUrls()).toEqual([jwksUrl, jwksUrl])
  })

  it('fetches the JWKS again once for an unknown kid', async () => {
    fetchMock
      .mockResolvedValueOnce(jwksResponse('first-key'))
      .mockResolvedValueOnce(jwksResponse('first-key', 'new-key'))

    await getMe('first-key').expect(200)
    await getMe('new-key').expect(200)

    expect(fetchedUrls()).toEqual([jwksUrl, jwksUrl])
  })

  it('rejects a token whose kid is still unknown after the second fetch', async () => {
    fetchMock.mockImplementation(async () => jwksResponse('first-key'))
    await getMe('first-key').expect(200)
    afterAuth.mockClear()

    await getMe('missing-key')
      .expect(401)
      .expect(({ body }) => expect(body.code).toBe('INVALID_TOKEN'))

    expect(fetchedUrls()).toEqual([jwksUrl, jwksUrl])
    expect(afterAuth).not.toHaveBeenCalled()
  })

  it('answers 503 when the JWKS cannot be fetched', async () => {
    fetchMock.mockRejectedValue(new Error('network down'))

    await getMe('first-key')
      .expect(503)
      .expect(({ body }) => expect(body.code).toBe('AUTH_PROVIDER_UNAVAILABLE'))

    expect(afterAuth).not.toHaveBeenCalled()
  })

  it('answers 503 when Auth0 cannot be reached on refresh, logout and register', async () => {
    fetchMock.mockRejectedValue(new Error('network down'))
    const requests = [
      { path: '/auth/refresh', body: { refreshToken: 'test-refresh' } },
      { path: '/auth/logout', body: { refreshToken: 'test-refresh' } },
      {
        path: '/auth/register',
        body: { email: 'profesor@atempo.test', password: 'test-password' },
      },
    ]

    for (const { path, body } of requests) {
      await request(app.getHttpServer())
        .post(path)
        .send(body)
        .expect(503)
        .expect((response) =>
          expect(response.body.code).toBe('AUTH_PROVIDER_UNAVAILABLE'),
        )
    }

    expect(fetchedUrls()).toEqual([
      'https://tenant.example.test/oauth/token',
      'https://tenant.example.test/oauth/revoke',
      'https://tenant.example.test/dbconnections/signup',
    ])
    expect(afterAuth).not.toHaveBeenCalled()
  })
})
