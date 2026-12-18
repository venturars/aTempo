import { createHash, createPublicKey, verify } from 'node:crypto'
import {
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import type { Sdk } from 'atempo-sdk'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { auth0RequestTimeoutMs, type Auth0Config } from './auth0-config'
import {
  Auth0RsaKey,
  Auth0UserInfo,
  isAuth0UserInfo,
  isJwtHeader,
  isJwtPayload,
  JwtHeader,
  JwtPayload,
} from './auth0-shapes'
import { Auth0SigningKeys } from './auth0-signing-keys'
import type { VerifiedIdentity } from './identity-provider'

type DecodedToken = {
  header: JwtHeader
  payload: JwtPayload
  signedContent: string
  signature: Buffer
}

// Comprueba que un access token es de Auth0 y sigue vigente.
@Injectable()
export class Auth0TokenVerifier {
  private readonly userInfoCache = new Map<
    string,
    { info: Auth0UserInfo; expires: number; timer: NodeJS.Timeout }
  >()
  private readonly pendingUserInfo = new Map<
    string,
    Promise<{ info: Auth0UserInfo; receivedAt: number }>
  >()
  constructor(
    private readonly signingKeys: Auth0SigningKeys,
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
  ) {}

  // Si el token no trae el par de correo y verificación, se usa el par de
  // /userinfo para el mismo sujeto y se comprueba que coincidan los datos comunes.
  async verify(
    accessToken: string,
    config: Auth0Config,
    fetchImpl: typeof fetch = fetch,
  ): Promise<VerifiedIdentity> {
    const payload = await this.verifyPayload(accessToken, config)
    const claimedEmail = readClaimedEmail(payload)
    const claimedVerified = payload.email_verified
    if (claimedEmail !== undefined && typeof claimedVerified === 'boolean') {
      return {
        email: this.sdk.normalizeEmail(claimedEmail),
        emailVerified: claimedVerified,
      }
    }

    const key = createHash('sha256')
      .update(config.issuer)
      .update('\0')
      .update(accessToken)
      .digest('hex')
    const now = Date.now()
    for (const [cacheKey, entry] of this.userInfoCache) {
      if (entry.expires <= now) this.removeCachedUserInfo(cacheKey)
    }
    const cached = this.userInfoCache.get(key)
    let pending = this.pendingUserInfo.get(key)
    if (!cached && !pending) {
      if (this.pendingUserInfo.size >= 1000) {
        throw new ServiceUnavailableException({
          code: 'AUTH_PROVIDER_UNAVAILABLE',
        })
      }
      pending = this.requestUserInfo(accessToken, config, fetchImpl).then(
        (info) => ({
          info,
          receivedAt: Date.now(),
        }),
      )
      this.pendingUserInfo.set(key, pending)
    }
    let result: { info: Auth0UserInfo; receivedAt: number }
    try {
      result = cached
        ? { info: cached.info, receivedAt: cached.expires - 5000 }
        : await pending!
    } finally {
      if (pending && this.pendingUserInfo.get(key) === pending)
        this.pendingUserInfo.delete(key)
    }
    if (!this.hasValidClaims(payload, config)) throw this.invalidToken()
    const userInfo = result.info
    const userInfoEmail = this.sdk.normalizeEmail(userInfo.email)
    const emailConflicts =
      claimedEmail !== undefined &&
      this.sdk.normalizeEmail(claimedEmail) !== userInfoEmail
    const verificationConflicts =
      typeof claimedVerified === 'boolean' &&
      typeof userInfo.email_verified === 'boolean' &&
      claimedVerified !== userInfo.email_verified
    if (
      userInfo.sub !== payload.sub ||
      emailConflicts ||
      verificationConflicts
    ) {
      throw this.invalidToken()
    }

    // Si otra petición con el mismo token ya guardó la respuesta compartida,
    // no se guarda de nuevo ni se expulsa nada.
    if (!cached && !this.userInfoCache.has(key)) {
      const expires = Math.min(result.receivedAt + 5000, payload.exp * 1000)
      if (expires > Date.now()) {
        if (this.userInfoCache.size >= 1000) {
          const oldest = this.userInfoCache.keys().next().value
          if (oldest !== undefined) this.removeCachedUserInfo(oldest)
        }
        const timer = setTimeout(
          () => this.removeCachedUserInfo(key),
          expires - Date.now(),
        )
        timer.unref()
        this.userInfoCache.set(key, {
          info: {
            sub: userInfo.sub,
            email: userInfo.email,
            email_verified: userInfo.email_verified,
          },
          expires,
          timer,
        })
      }
    }

    return {
      email: userInfoEmail,
      emailVerified: userInfo.email_verified === true,
    }
  }

  private removeCachedUserInfo(key: string): void {
    const entry = this.userInfoCache.get(key)
    if (entry) clearTimeout(entry.timer)
    this.userInfoCache.delete(key)
  }

  async verifySubject(
    accessToken: string,
    config: Auth0Config,
  ): Promise<string> {
    const payload = await this.verifyPayload(accessToken, config)
    return payload.sub
  }

  private async verifyPayload(
    accessToken: string,
    config: Auth0Config,
  ): Promise<JwtPayload> {
    const token = this.decode(accessToken)
    const key = await this.signingKeys.findSigningKey(
      config.issuer,
      token.header.kid,
    )
    if (key === undefined) throw this.invalidToken()

    const signatureIsValid = this.hasValidSignature(token, key)
    if (!signatureIsValid || !this.hasValidClaims(token.payload, config)) {
      throw this.invalidToken()
    }
    return token.payload
  }

  // La vía de respaldo requiere un sujeto y un correo en la respuesta.
  private async requestUserInfo(
    accessToken: string,
    config: Auth0Config,
    fetchImpl: typeof fetch,
  ): Promise<Auth0UserInfo> {
    const body = await this.fetchUserInfoBody(accessToken, config, fetchImpl)
    if (!isAuth0UserInfo(body)) throw this.invalidToken()
    return body
  }

  private async fetchUserInfoBody(
    accessToken: string,
    config: Auth0Config,
    fetchImpl: typeof fetch,
  ): Promise<unknown> {
    let response: Response
    try {
      response = await fetchImpl(`${config.issuer}userinfo`, {
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(auth0RequestTimeoutMs),
      })
    } catch {
      throw new ServiceUnavailableException({
        code: 'AUTH_PROVIDER_UNAVAILABLE',
      })
    }
    if (
      response.status === 408 ||
      response.status === 429 ||
      response.status >= 500
    ) {
      throw new ServiceUnavailableException({
        code: 'AUTH_PROVIDER_UNAVAILABLE',
      })
    }
    if (!response.ok) throw this.invalidToken()
    let body: string
    try {
      body = await response.text()
    } catch {
      throw new ServiceUnavailableException({
        code: 'AUTH_PROVIDER_UNAVAILABLE',
      })
    }
    try {
      return JSON.parse(body) as unknown
    } catch {
      throw this.invalidToken()
    }
  }

  private decode(accessToken: string): DecodedToken {
    const [encodedHeader, encodedPayload, encodedSignature] =
      accessToken.split('.')
    if (
      encodedHeader === undefined ||
      encodedPayload === undefined ||
      encodedSignature === undefined
    ) {
      throw this.invalidToken()
    }

    const header = this.decodeJson(encodedHeader)
    const payload = this.decodeJson(encodedPayload)
    if (!isJwtHeader(header) || !isJwtPayload(payload))
      throw this.invalidToken()

    return {
      header,
      payload,
      signedContent: `${encodedHeader}.${encodedPayload}`,
      signature: Buffer.from(encodedSignature, 'base64url'),
    }
  }

  private decodeJson(encodedPart: string): unknown {
    try {
      return JSON.parse(Buffer.from(encodedPart, 'base64url').toString('utf8'))
    } catch {
      throw this.invalidToken()
    }
  }

  private hasValidSignature(token: DecodedToken, key: Auth0RsaKey): boolean {
    try {
      return verify(
        'RSA-SHA256',
        Buffer.from(token.signedContent),
        createPublicKey({ key, format: 'jwk' }),
        token.signature,
      )
    } catch {
      throw this.invalidToken()
    }
  }

  private hasValidClaims(payload: JwtPayload, config: Auth0Config): boolean {
    const now = Math.floor(Date.now() / 1000)
    const audienceMatches =
      payload.aud === config.audience ||
      (Array.isArray(payload.aud) &&
        payload.aud.some((value) => value === config.audience))

    return (
      payload.iss === config.issuer &&
      audienceMatches &&
      payload.exp > now &&
      (payload.nbf === undefined || payload.nbf <= now)
    )
  }

  private invalidToken(): UnauthorizedException {
    return new UnauthorizedException({ code: 'INVALID_TOKEN' })
  }
}

// El correo del token cuenta solo si trae texto no vacío.
function readClaimedEmail(payload: JwtPayload): string | undefined {
  return payload.email !== undefined && payload.email.trim() !== ''
    ? payload.email
    : undefined
}
