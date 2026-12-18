import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import {
  Auth0Config,
  auth0RequestTimeoutMs,
  readAuth0Config,
} from './auth0-config'
import { isRecord } from './auth0-shapes'
import {
  createSignupRecoveryProof,
  readSignupRecoveryProof,
} from './auth0-signup-recovery-proof'
import { Auth0TokenVerifier } from './auth0-token-verifier'
import {
  Credentials,
  IdentityProvider,
  SignupNotCreated,
  SignupPasswordRejected,
  IssuedTokens,
  RenewedTokens,
  type VerifiedIdentity,
  type SignupRecoveryClaims,
} from './identity-provider'

@Injectable()
export class Auth0IdentityProvider extends IdentityProvider {
  constructor(private readonly tokenVerifier: Auth0TokenVerifier) {
    super()
  }

  createSignupRecoveryProof(claims: SignupRecoveryClaims): string {
    return createSignupRecoveryProof(claims)
  }

  readSignupRecoveryProof(
    proof: string | undefined,
    email: string,
    key: string | undefined,
    allowExpired?: boolean,
  ): string {
    return readSignupRecoveryProof(proof, email, key, allowExpired)
  }

  async signUp({ email, password }: Credentials): Promise<{ userId: string }> {
    let config: Auth0Config
    try {
      config = readAuth0Config()
    } catch (error) {
      if (
        error instanceof ServiceUnavailableException &&
        isRecord(error.getResponse()) &&
        (error.getResponse() as Record<string, unknown>).code ===
          'AUTH_PROVIDER_NOT_CONFIGURED'
      ) {
        throw new SignupNotCreated('AUTH_PROVIDER_NOT_CONFIGURED')
      }
      throw error
    }
    const response = await postToAuth0(config, 'dbconnections/signup', {
      client_id: config.clientId,
      email,
      password,
      connection: 'Username-Password-Authentication',
    })

    const result: unknown = await response.json().catch(() => null)
    if (!response.ok) throw signUpFailure(response.status, result)
    if (!isRecord(result) || !isFilledText(result._id)) throw invalidResponse()

    const rawId = result._id
    return { userId: rawId.startsWith('auth0|') ? rawId : `auth0|${rawId}` }
  }

  // Las credenciales solo viajan del router al endpoint de tokens de Auth0.
  async exchangeCredentials({
    email,
    password,
  }: Credentials): Promise<IssuedTokens> {
    const config = readAuth0Config()
    const response = await postToAuth0(config, 'oauth/token', {
      grant_type: 'password',
      username: email,
      password,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      audience: config.audience,
      scope: 'openid profile email offline_access',
    })

    const result: unknown = await response.json().catch(() => null)
    if (isRecord(result) && result.error === 'invalid_grant') {
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS' })
    }
    if (!response.ok) throw providerUnavailable()
    if (!isRecord(result) || !isFilledText(result.access_token)) {
      throw invalidResponse()
    }

    return {
      accessToken: result.access_token,
      ...(typeof result.expires_in === 'number'
        ? { expiresIn: result.expires_in }
        : {}),
      ...(isFilledText(result.refresh_token)
        ? { refreshToken: result.refresh_token }
        : {}),
    }
  }

  async renewTokens(refreshToken: string): Promise<RenewedTokens> {
    const config = readAuth0Config()
    const response = await postToAuth0(config, 'oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: config.clientId,
      client_secret: config.clientSecret,
    })

    const result: unknown = await response.json().catch(() => null)
    if (isRecord(result) && result.error === 'invalid_grant') {
      throw invalidRefreshToken()
    }
    if (!response.ok) throw providerUnavailable()
    if (!isRecord(result) || !isFilledText(result.access_token)) {
      throw invalidResponse()
    }

    return {
      accessToken: result.access_token,
      // Si Auth0 no rota el refresh token, sigue valiendo el recibido.
      refreshToken: isFilledText(result.refresh_token)
        ? result.refresh_token
        : refreshToken,
    }
  }

  async revokeRefreshToken(refreshToken: string): Promise<void> {
    const config = readAuth0Config()
    const response = await postToAuth0(config, 'oauth/revoke', {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      token: refreshToken,
    })

    const result: unknown = await response.json().catch(() => null)
    if (
      isRecord(result) &&
      (result.error === 'invalid_grant' || result.error === 'invalid_request')
    ) {
      throw invalidRefreshToken()
    }
    if (response.status === 400 || response.status === 401) {
      throw invalidRefreshToken()
    }
    if (!response.ok) throw providerUnavailable()
  }

  async verifyAccessToken(accessToken: string): Promise<VerifiedIdentity> {
    return this.tokenVerifier.verify(accessToken, readAuth0Config())
  }

  async verifyAccountId(accessToken: string): Promise<string> {
    return this.tokenVerifier.verifySubject(accessToken, readAuth0Config())
  }
}

function postToAuth0(
  config: Auth0Config,
  path: string,
  body: Record<string, string>,
): Promise<Response> {
  return fetch(`${config.issuer}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(auth0RequestTimeoutMs),
  }).catch(() => {
    throw providerUnavailable()
  })
}

function signUpFailure(status: number, result: unknown): Error {
  if (status === 429) return new SignupNotCreated('AUTH_PROVIDER_UNAVAILABLE')
  if (status === 408 || status >= 500 || !isRecord(result)) {
    return providerUnavailable()
  }
  if (result.code === 'invalid_signup') {
    return new BadRequestException({ code: 'INVALID_SIGNUP' })
  }
  if (result.code === 'user_exists') {
    return new ConflictException({ code: 'USER_EXISTS' })
  }
  if (
    result.code === 'invalid_password' ||
    result.name === 'PasswordStrengthError'
  ) {
    if (status === 400) return new SignupPasswordRejected()
    return new BadRequestException({ code: 'SIGNUP_WEAK_PASSWORD' })
  }
  if (
    status === 400 &&
    ((typeof result.code === 'string' && result.code.trim() !== '') ||
      result.name === 'BadRequestError')
  ) {
    return new BadRequestException({ code: 'INVALID_SIGNUP' })
  }
  return providerUnavailable()
}

function isFilledText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function providerUnavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({ code: 'AUTH_PROVIDER_UNAVAILABLE' })
}

function invalidResponse(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'AUTH_PROVIDER_INVALID_RESPONSE',
  })
}

function invalidRefreshToken(): UnauthorizedException {
  return new UnauthorizedException({ code: 'INVALID_REFRESH_TOKEN' })
}
