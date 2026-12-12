import { createPublicKey, verify } from 'node:crypto'
import { Inject, Injectable, UnauthorizedException } from '@nestjs/common'
import type { Sdk } from 'atempo-sdk'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import type { Auth0Config } from './auth0-config'
import {
  Auth0RsaKey,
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
  constructor(
    private readonly signingKeys: Auth0SigningKeys,
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
  ) {}

  async verify(
    accessToken: string,
    config: Auth0Config,
  ): Promise<VerifiedIdentity> {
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

    const subject = token.payload.sub
    const email = this.sdk.normalizeEmail(token.payload.email)
    if (token.payload.email_verified === true) {
      return { subject, email, emailOwnership: { subject, email } }
    }
    return { subject, email }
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
