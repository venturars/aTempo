import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common'

export class SignupPasswordRejected extends BadRequestException {
  constructor() {
    super({ code: 'SIGNUP_WEAK_PASSWORD' })
  }
}

export class SignupNotCreated extends ServiceUnavailableException {
  constructor(
    code: 'AUTH_PROVIDER_UNAVAILABLE' | 'AUTH_PROVIDER_NOT_CONFIGURED',
  ) {
    super({ code })
  }
}

// Lo que AuthService pide al proveedor de identidad. Es una clase abstracta para
// que Nest pueda usarla como token de inyección.

export type Credentials = { email: string; password: string }

export type IssuedTokens = {
  accessToken: string
  expiresIn?: number
  refreshToken?: string
}

export type RenewedTokens = { accessToken: string; refreshToken: string }

export type VerifiedIdentity = {
  email: string
  emailVerified: boolean
}

export type SignupRecoveryClaims = {
  email: string
  key: string
  subject: string
}

export abstract class IdentityProvider {
  abstract createSignupRecoveryProof(claims: SignupRecoveryClaims): string

  abstract readSignupRecoveryProof(
    proof: string | undefined,
    email: string,
    key: string | undefined,
    allowExpired?: boolean,
  ): string

  /** Crea la cuenta, sin abrir sesión. */
  abstract signUp(credentials: Credentials): Promise<{ userId: string }>

  abstract exchangeCredentials(credentials: Credentials): Promise<IssuedTokens>

  abstract renewTokens(refreshToken: string): Promise<RenewedTokens>

  abstract revokeRefreshToken(refreshToken: string): Promise<void>

  /** Recibe el access token sin el prefijo «Bearer». */
  abstract verifyAccessToken(accessToken: string): Promise<VerifiedIdentity>

  abstract verifyAccountId(accessToken: string): Promise<string>
}
