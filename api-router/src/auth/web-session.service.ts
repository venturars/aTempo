import { Inject, Injectable, UnauthorizedException } from '@nestjs/common'
import type { Sdk } from 'atempo-sdk'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { AuthService } from './auth.service'
import type { MeResponseDto } from './me-response.dto'
import { SignupRetry } from './signup-retry'
import { WebSessionDto } from './web-session.dto'

type WebIdentity = Pick<WebSessionDto, 'email' | 'profile'>
// Los valores de las tres cookies web; identity es el de atempo_identity.
type WebCookies = {
  accessToken: string
  refreshToken?: string
  identity: string
  signupRecovery?: string
}
type OpenedWebSession = {
  cookies: WebCookies
  user: WebSessionDto
  recoveryProof?: string
}

@Injectable()
export class WebSessionService {
  constructor(
    private readonly authService: AuthService,
    private readonly signupRetry: SignupRetry,
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
  ) {}

  async login(emailInput: string, password: string): Promise<OpenedWebSession> {
    const email = this.sdk.normalizeEmail(emailInput)
    const tokens = await this.authService.login(email, password)
    if (!tokens.refreshToken?.trim()) throw this.invalidCredentials()

    const user = await this.getWebSession(tokens.accessToken)
    if (user === null) throw this.invalidCredentials()
    const cookies = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      identity: this.serializeIdentity(user),
    }
    return { cookies, user }
  }

  // Recover an interrupted organization signup with the account credentials.
  async recoverSignup(
    emailInput: string,
    password: string,
    proof: string | undefined,
    key: string | undefined,
  ): Promise<OpenedWebSession> {
    const email = this.sdk.normalizeEmail(emailInput)
    const originalSubject = this.authService.readSignupRecoveryProof(
      proof,
      email,
      key,
    )
    const tokens = await this.authService.login(email, password)
    const authorization = `Bearer ${tokens.accessToken}`
    const verified = await this.authService.verifyAccessToken(authorization)
    const subject = await this.authService.verifyAccountId(authorization)
    if (
      subject !== originalSubject ||
      this.sdk.normalizeEmail(verified.email) !== email ||
      tokens.refreshToken === undefined
    )
      throw this.invalidCredentials()
    const user: WebSessionDto = {
      email,
      profile: this.sdk.getNewAccountWebProfile(),
      person: null,
    }
    return {
      cookies: {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        identity: this.serializeIdentity(user),
        signupRecovery: JSON.stringify({ proof, key }),
      },
      user,
    }
  }

  async getWebSession(accessToken: string): Promise<WebSessionDto | null> {
    if (this.sdk.usesPersistentDirectory) {
      await this.authService.requireEmailOwnership(`Bearer ${accessToken}`)
    }
    const verified = await this.authService.getAuthenticatedUser(
      `Bearer ${accessToken}`,
      'reject',
    )
    const session = this.sessionFromVerifiedEmail(
      verified.email,
      verified.person,
    )
    return session === undefined
      ? null
      : { ...session, person: verified.person }
  }

  async getWebIdentity(
    accessToken: string,
  ): Promise<WebSessionDto | MeResponseDto | null> {
    const { email, emailVerified } = await this.authService.verifyAccessToken(
      `Bearer ${accessToken}`,
    )
    if (!emailVerified) {
      return this.sdk.usesPersistentDirectory ? { email, person: null } : null
    }
    return this.getWebSession(accessToken)
  }

  // Renueva los tokens y vuelve a decidir el perfil de la cuenta.
  async refresh(
    refreshToken: string,
    signupRecovery?: string,
  ): Promise<WebCookies> {
    const renewed = await this.authService.refreshToken(refreshToken)
    const session = await this.sessionFromAccessToken(
      renewed.token,
      signupRecovery,
    )
    return {
      accessToken: renewed.token,
      refreshToken: renewed.refreshToken,
      identity: this.serializeIdentity(session),
      signupRecovery,
    }
  }

  private sessionFromVerifiedEmail(
    email: string,
    person: WebSessionDto['person'],
  ): WebIdentity | undefined {
    const normalized = this.sdk.normalizeEmail(email)
    const profile = this.sdk.findWebProfile({
      email: normalized,
      person:
        person === null
          ? null
          : {
              roles: person.roles,
              invitationStatus: person.invitation_status,
            },
      allowDemo: this.authService.usesMockIdentity,
    })
    return profile === undefined ? undefined : { email: normalized, profile }
  }

  private async sessionFromAccessToken(
    accessToken: string,
    signupRecovery?: string,
  ): Promise<WebIdentity> {
    const authorization = `Bearer ${accessToken}`
    if (this.sdk.usesPersistentDirectory) {
      const identity = await this.authService.verifyAccessToken(authorization)
      if (!identity.emailVerified) {
        return this.sessionFromSignupProof(
          authorization,
          identity.email,
          signupRecovery,
        )
      }
      await this.authService.requireEmailOwnership(authorization)
    }
    if (this.authService.usesMockIdentity) {
      const email = await this.authService.requireEmailOwnership(authorization)
      const demo = this.sessionFromVerifiedEmail(email, null)
      if (demo !== undefined) return demo
    }
    const verified = await this.authService.getAuthenticatedUser(
      authorization,
      'reject',
    )
    if (verified.person === null && signupRecovery) {
      return this.sessionFromSignupProof(
        authorization,
        verified.email,
        signupRecovery,
      )
    }
    const session = this.sessionFromVerifiedEmail(
      verified.email,
      verified.person,
    )
    if (session === undefined) throw this.invalidCredentials()
    return session
  }

  private async sessionFromSignupProof(
    authorization: string,
    email: string,
    signupRecovery?: string,
  ): Promise<WebIdentity> {
    try {
      if (!signupRecovery) throw this.invalidCredentials()
      const data = JSON.parse(signupRecovery) as {
        proof?: string
        key?: string
      }
      const normalized = this.sdk.normalizeEmail(email)
      const expected = this.authService.readSignupRecoveryProof(
        data.proof,
        normalized,
        data.key,
      )
      const subject = await this.authService.verifyAccountId(authorization)
      if (subject !== expected) throw this.invalidCredentials()
      return { email: normalized, profile: this.sdk.getNewAccountWebProfile() }
    } catch {
      throw this.invalidCredentials()
    }
  }

  // Crear cuenta en la web es el alta de una organización: quien se registra será su admin.
  // La persona aún no existe; la crea POST /organizations justo después.
  async register(
    emailInput: string,
    password: string,
    idempotencyKey?: string,
  ): Promise<OpenedWebSession> {
    const email = this.sdk.normalizeEmail(emailInput)
    const registered =
      idempotencyKey === undefined
        ? await this.authService.register(email, password, undefined, true)
        : await this.signupRetry.register(idempotencyKey, email, (progress) =>
            this.authService.register(email, password, progress, true),
          )
    const user: WebSessionDto = {
      email,
      profile: this.sdk.getNewAccountWebProfile(),
      person: null,
    }
    const recoveryProof =
      idempotencyKey === undefined
        ? undefined
        : this.authService.createSignupRecoveryProof({
            email,
            key: idempotencyKey,
            subject: registered.userId,
          })
    const cookies = {
      accessToken: registered.token,
      refreshToken: registered.refreshToken,
      identity: this.serializeIdentity(user),
      signupRecovery: recoveryProof
        ? JSON.stringify({ proof: recoveryProof, key: idempotencyKey })
        : undefined,
    }
    return { cookies, user, recoveryProof }
  }

  async revoke(refreshToken: string | undefined): Promise<void> {
    if (refreshToken === undefined) return
    try {
      await this.authService.logout(refreshToken)
    } catch {
      // La cookie se borra aunque Auth0 no responda a la revocación.
    }
  }

  private serializeIdentity({ email, profile }: WebIdentity): string {
    return JSON.stringify({ email, profile })
  }

  private invalidCredentials(): UnauthorizedException {
    return new UnauthorizedException({ code: 'INVALID_CREDENTIALS' })
  }
}
