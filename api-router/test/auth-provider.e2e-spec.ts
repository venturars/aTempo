import { INestApplication } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import { ok, type Sdk } from 'atempo-sdk'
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

const subject = 'auth0|Person'
const canonicalEmail = 'persona@escuela.test'
const identityClaims = {
  sub: subject,
  email: '  Persona@Escuela.test  ',
  email_verified: true,
}
const userInfoBody = {
  sub: subject,
  email: '  Persona@Escuela.test  ',
  email_verified: false,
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
      .mockResolvedValue(ok({ email: canonicalEmail, person: null }))
  })

  afterEach(async () => {
    await app.close()
    jest.restoreAllMocks()
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnvironment)) delete process.env[key]
    }
    Object.assign(process.env, originalEnvironment)
  })

  function getMe(
    kid: string,
    claims: Parameters<typeof auth0AccessToken>[1] = identityClaims,
  ) {
    return request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${auth0AccessToken(kid, claims)}`)
  }

  function fetchedUrls(): string[] {
    return fetchMock.mock.calls.map(([input]) => String(input))
  }

  it('reports a signed verified email with its normalized address', async () => {
    fetchMock.mockResolvedValueOnce(auth0JwksResponse('first-key'))
    const token = auth0AccessToken('first-key', {
      ...identityClaims,
      email_verified: true,
    })

    await expect(
      app.get(IdentityProvider).verifyAccessToken(token),
    ).resolves.toEqual({
      email: canonicalEmail,
      emailVerified: true,
    })
  })

  it.each([
    ['absent', undefined],
    ['false', false],
    ['a string', 'true'],
  ])(
    'reports an unverified email when email_verified is %s',
    async (_label, emailVerified) => {
      fetchMock.mockResolvedValueOnce(auth0JwksResponse('first-key'))
      // Sin booleano en el token, el verificador pide el dato a /userinfo.
      if (typeof emailVerified !== 'boolean') {
        fetchMock.mockResolvedValueOnce(Response.json(userInfoBody))
      }
      const token = auth0AccessToken('first-key', {
        ...identityClaims,
        email_verified: emailVerified,
      })

      await expect(
        app.get(IdentityProvider).verifyAccessToken(token),
      ).resolves.toEqual({
        email: canonicalEmail,
        emailVerified: false,
      })
    },
  )

  it('keeps GET /auth/me available to an unverified Bearer identity without resolving a person', async () => {
    fetchMock.mockResolvedValueOnce(auth0JwksResponse('first-key'))

    await getMe('first-key', {
      ...identityClaims,
      email_verified: false,
    }).expect(200, { email: canonicalEmail, person: null })
    expect(afterAuth).not.toHaveBeenCalled()
  })

  it('keeps the web cookie for an unverified identity without assigning a profile', async () => {
    fetchMock.mockResolvedValueOnce(auth0JwksResponse('first-key'))
    const token = auth0AccessToken('first-key', {
      ...identityClaims,
      email: 'pendiente@escuela.test',
      email_verified: false,
    })

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', `atempo_access=${token}`)
      .expect(401)
      .expect(({ body, headers }) => {
        expect(body.code).toBe('WEB_PROFILE_UNAVAILABLE')
        expect(headers['set-cookie']).toBeUndefined()
      })
    expect(afterAuth).not.toHaveBeenCalled()
  })

  it('keeps the identity from /userinfo without resolving a person for an unverified email', async () => {
    fetchMock
      .mockResolvedValueOnce(auth0JwksResponse('first-key'))
      .mockResolvedValueOnce(Response.json(userInfoBody))

    await getMe('first-key', { sub: subject }).expect(200, {
      email: canonicalEmail,
      person: null,
    })
    expect(fetchedUrls()).toEqual([
      auth0JwksUrl,
      'https://tenant.example.test/userinfo',
    ])
    expect(afterAuth).not.toHaveBeenCalled()
  })

  it('resolves a person when /userinfo supplies a verified email', async () => {
    fetchMock
      .mockResolvedValueOnce(auth0JwksResponse('first-key'))
      .mockResolvedValueOnce(
        Response.json({ ...userInfoBody, email_verified: true }),
      )

    await getMe('first-key', { sub: subject }).expect(200, {
      email: canonicalEmail,
      person: null,
    })
    expect(afterAuth).toHaveBeenCalledWith({ email: canonicalEmail })
  })

  it('does not combine an email from the token with verification absent from userinfo', async () => {
    fetchMock
      .mockResolvedValueOnce(auth0JwksResponse('first-key'))
      .mockResolvedValueOnce(
        Response.json({ sub: subject, email: canonicalEmail }),
      )

    await getMe('first-key', {
      sub: subject,
      email: canonicalEmail,
    }).expect(200, { email: canonicalEmail, person: null })
    expect(afterAuth).not.toHaveBeenCalled()
  })

  it.each([
    ['a different subject', { sub: 'auth0|other' }],
    ['a different email', { email: 'other@atempo.test' }],
  ])('rejects userinfo with %s', async (_label, difference) => {
    fetchMock
      .mockResolvedValueOnce(auth0JwksResponse('first-key'))
      .mockResolvedValueOnce(
        Response.json({ ...userInfoBody, email_verified: true, ...difference }),
      )

    await getMe('first-key', {
      sub: subject,
      email: canonicalEmail,
    }).expect(401, { code: 'INVALID_TOKEN' })
    expect(afterAuth).not.toHaveBeenCalled()
  })

  it('rejects conflicting verification claims instead of combining sources', async () => {
    fetchMock
      .mockResolvedValueOnce(auth0JwksResponse('first-key'))
      .mockResolvedValueOnce(Response.json(userInfoBody))

    await getMe('first-key', { sub: subject, email_verified: true }).expect(
      401,
      { code: 'INVALID_TOKEN' },
    )
    expect(afterAuth).not.toHaveBeenCalled()
  })

  it('answers 401 INVALID_TOKEN when /userinfo fails for a token without email claims', async () => {
    fetchMock
      .mockResolvedValueOnce(auth0JwksResponse('first-key'))
      .mockResolvedValueOnce(new Response('denied', { status: 401 }))

    await getMe('first-key', { sub: subject }).expect(401, {
      code: 'INVALID_TOKEN',
    })
    expect(afterAuth).not.toHaveBeenCalled()
  })

  it('reports a temporary provider outage when userinfo is unavailable', async () => {
    fetchMock
      .mockResolvedValueOnce(auth0JwksResponse('first-key'))
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))

    await getMe('first-key', { sub: subject }).expect(503, {
      code: 'AUTH_PROVIDER_UNAVAILABLE',
    })
    expect(afterAuth).not.toHaveBeenCalled()
  })

  it('rejects a token with a boolean verification claim and an invalid signature', async () => {
    fetchMock.mockResolvedValueOnce(auth0JwksResponse('first-key'))
    const token = auth0AccessToken('first-key', {
      ...identityClaims,
      email_verified: true,
    })

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${withInvalidSignature(token)}`)
      .expect(401, { code: 'INVALID_TOKEN' })
    expect(afterAuth).not.toHaveBeenCalled()
  })

  it('reuses the signing keys for a second GET /auth/me', async () => {
    fetchMock.mockImplementation(async () => auth0JwksResponse('first-key'))

    await getMe('first-key').expect(200)
    await getMe('first-key').expect(200)

    expect(fetchedUrls()).toEqual([auth0JwksUrl])
  })

  it('fetches the JWKS again after the signing keys are 5 minutes old', async () => {
    const firstFetchTime = Date.now()
    const clock = jest.spyOn(Date, 'now').mockReturnValue(firstFetchTime)
    fetchMock.mockImplementation(async () => auth0JwksResponse('first-key'))
    await getMe('first-key').expect(200)

    clock.mockReturnValue(firstFetchTime + 5 * 60_000 - 1)
    await getMe('first-key').expect(200)
    expect(fetchedUrls()).toEqual([auth0JwksUrl])

    clock.mockReturnValue(firstFetchTime + 5 * 60_000)
    await getMe('first-key').expect(200)
    expect(fetchedUrls()).toEqual([auth0JwksUrl, auth0JwksUrl])
  })

  it('fetches the JWKS again once for an unknown kid', async () => {
    fetchMock
      .mockResolvedValueOnce(auth0JwksResponse('first-key'))
      .mockResolvedValueOnce(auth0JwksResponse('first-key', 'new-key'))

    await getMe('first-key').expect(200)
    await getMe('new-key').expect(200)

    expect(fetchedUrls()).toEqual([auth0JwksUrl, auth0JwksUrl])
  })

  it('rejects a token whose kid is still unknown after the second fetch', async () => {
    fetchMock.mockImplementation(async () => auth0JwksResponse('first-key'))
    await getMe('first-key').expect(200)
    afterAuth.mockClear()

    await getMe('missing-key')
      .expect(401)
      .expect(({ body }) => expect(body.code).toBe('INVALID_TOKEN'))

    expect(fetchedUrls()).toEqual([auth0JwksUrl, auth0JwksUrl])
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
