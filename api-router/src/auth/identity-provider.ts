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

export abstract class IdentityProvider {
  /** Crea la cuenta, sin abrir sesión. */
  abstract signUp(credentials: Credentials): Promise<{ userId: string }>

  abstract exchangeCredentials(credentials: Credentials): Promise<IssuedTokens>

  abstract renewTokens(refreshToken: string): Promise<RenewedTokens>

  abstract revokeRefreshToken(refreshToken: string): Promise<void>

  /** Recibe el access token sin el prefijo «Bearer». */
  abstract verifyAccessToken(accessToken: string): Promise<VerifiedIdentity>

  abstract verifyAccountId(accessToken: string): Promise<string>
}
