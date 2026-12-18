import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import { createSdk } from 'atempo-sdk'
import { Auth0Config } from '../src/auth/auth0-config'
import { Auth0SigningKeys } from '../src/auth/auth0-signing-keys'
import { Auth0TokenVerifier } from '../src/auth/auth0-token-verifier'
import {
  auth0AccessToken,
  auth0Config as auth0EnvironmentConfig,
  auth0JwksResponse,
  auth0JwksUrl,
  withInvalidSignature,
} from './support/auth0-token'

const config: Auth0Config = {
  issuer: `https://${auth0EnvironmentConfig.AUTH0_DOMAIN}/`,
  clientId: auth0EnvironmentConfig.AUTH0_CLIENT_ID,
  clientSecret: auth0EnvironmentConfig.AUTH0_CLIENT_SECRET,
  audience: auth0EnvironmentConfig.AUTH0_AUDIENCE,
}
const userInfoUrl = `${config.issuer}userinfo`
const subject = 'auth0|Person'
const canonicalEmail = 'profesor@atempo.test'

// Access token como lo emite Auth0 para la API: sin email ni email_verified.
function tokenWithoutEmailClaims(): string {
  return auth0AccessToken('key', { sub: subject })
}

function userInfoResponse(body: unknown, status = 200): Response {
  return Response.json(body, { status })
}

function rejectionCode(reason: unknown): unknown {
  return reason instanceof UnauthorizedException
    ? reason.getResponse()
    : undefined
}

describe('Auth0TokenVerifier (unit)', () => {
  let verifier: Auth0TokenVerifier
  let jwksFetch: jest.SpyInstance
  let userInfoFetch: jest.Mock

  beforeEach(() => {
    // La clave JWKS la pide el verificador con el fetch global.
    jwksFetch = jest
      .spyOn(global, 'fetch')
      .mockImplementation(async () => auth0JwksResponse('key'))
    userInfoFetch = jest.fn()
    const sdk = createSdk({ persistence: 'development' })
    verifier = new Auth0TokenVerifier(new Auth0SigningKeys(), sdk)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('deduplicates concurrent and consecutive requests for the same token', async () => {
    userInfoFetch.mockImplementation(async () =>
      userInfoResponse({
        sub: subject,
        email: canonicalEmail,
        email_verified: true,
      }),
    )
    const token = tokenWithoutEmailClaims()
    const results = await Promise.all([
      verifier.verify(token, config, userInfoFetch),
      verifier.verify(token, config, userInfoFetch),
    ])
    await verifier.verify(token, config, userInfoFetch)
    expect(results).toEqual([
      { email: canonicalEmail, emailVerified: true },
      { email: canonicalEmail, emailVerified: true },
    ])
    expect(userInfoFetch).toHaveBeenCalledTimes(1)
  })

  it('removes expired identity data without another request', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] })
    userInfoFetch.mockResolvedValue(
      userInfoResponse({ sub: subject, email: canonicalEmail }),
    )
    await verifier.verify(tokenWithoutEmailClaims(), config, userInfoFetch)
    const cache = (
      verifier as unknown as { userInfoCache: Map<string, unknown> }
    ).userInfoCache
    expect(cache.size).toBe(1)
    jest.advanceTimersByTime(5000)
    expect(cache.size).toBe(0)
    jest.useRealTimers()
  })

  it('rejects concurrent unadmitted requests when pending operations are full', async () => {
    const pending = (
      verifier as unknown as { pendingUserInfo: Map<string, unknown> }
    ).pendingUserInfo
    for (let index = 0; index < 1000; index++) {
      pending.set(String(index), new Promise(() => {}))
    }
    const token = tokenWithoutEmailClaims()
    const results = await Promise.allSettled([
      verifier.verify(token, config, userInfoFetch),
      verifier.verify(token, config, userInfoFetch),
    ])
    expect(
      results.every(
        (result) =>
          result.status === 'rejected' &&
          result.reason instanceof ServiceUnavailableException,
      ),
    ).toBe(true)
    expect(userInfoFetch).not.toHaveBeenCalled()
    expect(pending.size).toBe(1000)
  })

  it('does not share cached identities between different tokens', async () => {
    userInfoFetch.mockImplementation(async () =>
      userInfoResponse({
        sub: subject,
        email: canonicalEmail,
        email_verified: true,
      }),
    )
    await verifier.verify(tokenWithoutEmailClaims(), config, userInfoFetch)
    await verifier.verify(
      auth0AccessToken('key', {
        sub: subject,
        exp: Math.floor(Date.now() / 1000) + 3500,
      }),
      config,
      userInfoFetch,
    )
    expect(userInfoFetch).toHaveBeenCalledTimes(2)
  })

  it('retries after a provider failure', async () => {
    userInfoFetch.mockResolvedValueOnce(userInfoResponse({}, 429))
    userInfoFetch.mockResolvedValueOnce(
      userInfoResponse({
        sub: subject,
        email: canonicalEmail,
        email_verified: true,
      }),
    )
    const token = tokenWithoutEmailClaims()
    await expect(
      verifier.verify(token, config, userInfoFetch),
    ).rejects.toBeInstanceOf(ServiceUnavailableException)
    await expect(
      verifier.verify(token, config, userInfoFetch),
    ).resolves.toEqual({ email: canonicalEmail, emailVerified: true })
    expect(userInfoFetch).toHaveBeenCalledTimes(2)
  })

  it('evicts the oldest identity when the cache reaches its capacity', async () => {
    userInfoFetch.mockImplementation(async () =>
      userInfoResponse({ sub: subject, email: canonicalEmail }),
    )
    const first = auth0AccessToken('key', {
      sub: subject,
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
    await verifier.verify(first, config, userInfoFetch)
    for (let index = 1; index <= 1000; index++) {
      const token = auth0AccessToken('key', {
        sub: subject,
        exp: Math.floor(Date.now() / 1000) + 3600 + index,
      })
      await verifier.verify(token, config, userInfoFetch)
    }
    await verifier.verify(first, config, userInfoFetch)
    expect(userInfoFetch).toHaveBeenCalledTimes(1002)
  }, 30000)

  it('keeps a valid identity when concurrent requests share a new token on a full cache', async () => {
    userInfoFetch.mockImplementation(async () =>
      userInfoResponse({ sub: subject, email: canonicalEmail }),
    )
    const tokenWithExpiration = (index: number): string =>
      auth0AccessToken('key', {
        sub: subject,
        exp: Math.floor(Date.now() / 1000) + 3600 + index,
      })
    const oldest = tokenWithExpiration(0)
    await verifier.verify(oldest, config, userInfoFetch)
    for (let index = 1; index < 999; index++) {
      await verifier.verify(tokenWithExpiration(index), config, userInfoFetch)
    }
    const newToken = tokenWithExpiration(999)
    await Promise.all([
      verifier.verify(newToken, config, userInfoFetch),
      verifier.verify(newToken, config, userInfoFetch),
    ])
    expect(userInfoFetch).toHaveBeenCalledTimes(1000)
    await verifier.verify(oldest, config, userInfoFetch)
    expect(userInfoFetch).toHaveBeenCalledTimes(1000)
  }, 30000)

  it('retries after a conflicting subject instead of caching it', async () => {
    userInfoFetch
      .mockResolvedValueOnce(
        userInfoResponse({ sub: 'other', email: canonicalEmail }),
      )
      .mockResolvedValueOnce(
        userInfoResponse({ sub: subject, email: canonicalEmail }),
      )
    const token = tokenWithoutEmailClaims()
    await expect(
      verifier.verify(token, config, userInfoFetch),
    ).rejects.toBeInstanceOf(UnauthorizedException)
    await expect(
      verifier.verify(token, config, userInfoFetch),
    ).resolves.toEqual({ email: canonicalEmail, emailVerified: false })
    expect(userInfoFetch).toHaveBeenCalledTimes(2)
  })

  it('rejects a token that expires while userinfo is pending', async () => {
    const now = Date.now()
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now)
    let release!: (response: Response) => void
    userInfoFetch.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve
        }),
    )
    const token = auth0AccessToken('key', {
      sub: subject,
      exp: Math.floor(now / 1000) + 1,
    })
    const result = verifier.verify(token, config, userInfoFetch)
    while (!release) await new Promise((resolve) => setImmediate(resolve))
    clock.mockReturnValue(now + 2000)
    release(userInfoResponse({ sub: subject, email: canonicalEmail }))
    await expect(result).rejects.toBeInstanceOf(UnauthorizedException)
    await expect(
      verifier.verify(token, config, userInfoFetch),
    ).rejects.toBeInstanceOf(UnauthorizedException)
    expect(userInfoFetch).toHaveBeenCalledTimes(1)
  })

  it('refreshes identity after five seconds', async () => {
    const now = Date.now()
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now)
    userInfoFetch
      .mockResolvedValueOnce(
        userInfoResponse({
          sub: subject,
          email: canonicalEmail,
          email_verified: true,
        }),
      )
      .mockResolvedValueOnce(
        userInfoResponse({
          sub: subject,
          email: 'otra@atempo.test',
          email_verified: false,
        }),
      )
    const token = tokenWithoutEmailClaims()
    await verifier.verify(token, config, userInfoFetch)
    clock.mockReturnValue(now + 5001)
    await expect(
      verifier.verify(token, config, userInfoFetch),
    ).resolves.toEqual({ email: 'otra@atempo.test', emailVerified: false })
    expect(userInfoFetch).toHaveBeenCalledTimes(2)
  })

  it.each([true, false])(
    'uses the complete claims of the token without /userinfo when verification is %s',
    async (emailVerified) => {
      const token = auth0AccessToken('key', {
        sub: subject,
        email: '  Profesor@aTempo.test ',
        email_verified: emailVerified,
      })

      await expect(
        verifier.verify(token, config, userInfoFetch),
      ).resolves.toEqual({ email: canonicalEmail, emailVerified })
      expect(userInfoFetch).not.toHaveBeenCalled()
    },
  )

  it('takes email and email_verified from /userinfo when the token has no claims', async () => {
    userInfoFetch.mockResolvedValueOnce(
      userInfoResponse({
        sub: subject,
        email: '  Profesor@aTempo.test ',
        email_verified: true,
      }),
    )

    await expect(
      verifier.verify(tokenWithoutEmailClaims(), config, userInfoFetch),
    ).resolves.toEqual({ email: 'profesor@atempo.test', emailVerified: true })
    expect(userInfoFetch).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the email', { email: '  Profesor@aTempo.test ' }],
    ['the verification status', { email_verified: true }],
  ])(
    'accepts a complete /userinfo pair when the token only supplies %s',
    async (_claim, claims) => {
      const token = auth0AccessToken('key', { sub: subject, ...claims })
      userInfoFetch.mockResolvedValueOnce(
        userInfoResponse({
          sub: subject,
          email: canonicalEmail,
          email_verified: true,
        }),
      )

      await expect(
        verifier.verify(token, config, userInfoFetch),
      ).resolves.toEqual({ email: canonicalEmail, emailVerified: true })
    },
  )

  it('keeps the /userinfo address unverified when its verification status is absent', async () => {
    const token = auth0AccessToken('key', {
      sub: subject,
      email_verified: true,
    })
    userInfoFetch.mockResolvedValueOnce(
      userInfoResponse({ sub: subject, email: canonicalEmail }),
    )

    await expect(
      verifier.verify(token, config, userInfoFetch),
    ).resolves.toEqual({ email: canonicalEmail, emailVerified: false })
  })

  it.each([
    ['subject is absent', {}, { email: canonicalEmail, email_verified: true }],
    [
      'subject differs',
      {},
      { sub: 'auth0|Other', email: canonicalEmail, email_verified: true },
    ],
    [
      'email differs',
      { email: canonicalEmail },
      { sub: subject, email: 'otra@atempo.test', email_verified: true },
    ],
    [
      'verification status differs',
      { email_verified: false },
      { sub: subject, email: canonicalEmail, email_verified: true },
    ],
  ])(
    'rejects INVALID_TOKEN when the /userinfo %s',
    async (_reason, claims, userInfo) => {
      const token = auth0AccessToken('key', { sub: subject, ...claims })
      userInfoFetch.mockResolvedValueOnce(userInfoResponse(userInfo))

      const result = await verifier
        .verify(token, config, userInfoFetch)
        .catch(rejectionCode)

      expect(result).toEqual({ code: 'INVALID_TOKEN' })
    },
  )

  it('calls /userinfo with the same access token', async () => {
    const token = tokenWithoutEmailClaims()
    userInfoFetch.mockResolvedValueOnce(
      userInfoResponse({
        sub: subject,
        email: 'profesor@atempo.test',
        email_verified: false,
      }),
    )

    await verifier.verify(token, config, userInfoFetch)

    const [url, init] = userInfoFetch.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(userInfoUrl)
    expect(init.headers).toEqual({ authorization: `Bearer ${token}` })
    expect(init.signal).toBeDefined()
  })

  it('reports an unverified email when /userinfo says email_verified is false', async () => {
    userInfoFetch.mockResolvedValueOnce(
      userInfoResponse({
        sub: subject,
        email: 'profesor@atempo.test',
        email_verified: false,
      }),
    )

    await expect(
      verifier.verify(tokenWithoutEmailClaims(), config, userInfoFetch),
    ).resolves.toEqual({ email: 'profesor@atempo.test', emailVerified: false })
  })

  it.each([
    ['an HTTP error', async () => userInfoResponse({ error: 'x' }, 401)],
    [
      'a body without email',
      async () => userInfoResponse({ sub: subject, email_verified: true }),
    ],
    [
      'an empty email',
      async () => userInfoResponse({ sub: subject, email: '   ' }),
    ],
    ['a non-JSON body', async () => new Response('<html>')],
  ])(
    'rejects with INVALID_TOKEN when /userinfo fails with %s',
    async (_label, respond) => {
      userInfoFetch.mockImplementationOnce(respond)

      const reason = await verifier
        .verify(tokenWithoutEmailClaims(), config, userInfoFetch)
        .then(
          () => undefined,
          (error: unknown) => error,
        )

      expect(rejectionCode(reason)).toEqual({ code: 'INVALID_TOKEN' })
    },
  )

  it.each([
    ['a network error', () => Promise.reject(new Error('network down'))],
    [
      'a service outage',
      async () => userInfoResponse({ error: 'unavailable' }, 503),
    ],
    ['rate limiting', async () => userInfoResponse({ error: 'limited' }, 429)],
    [
      'a timeout response',
      async () => userInfoResponse({ error: 'timeout' }, 408),
    ],
    [
      'a response stream failure',
      async () =>
        ({
          ok: true,
          status: 200,
          text: async () => {
            throw new TypeError('connection lost')
          },
        }) as unknown as Response,
    ],
  ])('reports provider unavailability for %s', async (_label, respond) => {
    userInfoFetch.mockImplementationOnce(respond)
    const reason = await verifier
      .verify(tokenWithoutEmailClaims(), config, userInfoFetch)
      .catch((error: unknown) => error)
    expect(reason).toBeInstanceOf(ServiceUnavailableException)
    expect((reason as ServiceUnavailableException).getResponse()).toEqual({
      code: 'AUTH_PROVIDER_UNAVAILABLE',
    })
  })

  it('rejects an invalid signature without calling /userinfo', async () => {
    const token = withInvalidSignature(
      auth0AccessToken('key', {
        sub: subject,
        email: 'profesor@atempo.test',
        email_verified: true,
      }),
    )

    const reason = await verifier.verify(token, config, userInfoFetch).then(
      () => undefined,
      (error: unknown) => error,
    )

    expect(rejectionCode(reason)).toEqual({ code: 'INVALID_TOKEN' })
    expect(userInfoFetch).not.toHaveBeenCalled()
    expect(jwksFetch).toHaveBeenCalledWith(auth0JwksUrl, expect.anything())
  })
})
