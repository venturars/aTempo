import { Inject, Injectable, UnauthorizedException } from '@nestjs/common'
import type { Sdk } from 'atempo-sdk'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { AuthService } from './auth.service'
import type { MeResponseDto } from './me-response.dto'
import { WebSessionDto } from './web-session.dto'

type WebIdentity = Pick<WebSessionDto, 'email' | 'profile'>
// Los valores de las tres cookies web; identity es el de atempo_identity.
type WebCookies = {
  accessToken: string
  refreshToken?: string
  identity: string
}
type OpenedWebSession = { cookies: WebCookies; user: WebSessionDto }

@Injectable()
export class WebSessionService {
  constructor(
    private readonly authService: AuthService,
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
  ) {}

  async login(emailInput: string, password: string): Promise<OpenedWebSession> {
    const email = this.sdk.normalizeEmail(emailInput)
    const tokens = await this.authService.login(email, password)

    try {
      const user = await this.getWebSession(tokens.accessToken)
      if (user === null) throw this.invalidCredentials()
      const cookies = {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        identity: this.serializeIdentity(user),
      }
      return { cookies, user }
    } catch (error) {
      await this.revoke(tokens.refreshToken)
      throw error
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
  async refresh(refreshToken: string): Promise<WebCookies> {
    const renewed = await this.authService.refreshToken(refreshToken)
    const session = await this.sessionFromAccessToken(renewed.token)
    return {
      accessToken: renewed.token,
      refreshToken: renewed.refreshToken,
      identity: this.serializeIdentity(session),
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
  ): Promise<WebIdentity> {
    const authorization = `Bearer ${accessToken}`
    if (this.authService.usesMockIdentity) {
      const email = await this.authService.requireEmailOwnership(authorization)
      const demo = this.sessionFromVerifiedEmail(email, null)
      if (demo !== undefined) return demo
    }
    const session = await this.getWebSession(accessToken)
    if (session === null) throw this.invalidCredentials()
    return session
  }

  // Crear cuenta en la web es el alta de una organización: quien se registra será su admin.
  // La persona aún no existe; la crea POST /organizations justo después (#238).
  async register(
    emailInput: string,
    password: string,
  ): Promise<OpenedWebSession> {
    const email = this.sdk.normalizeEmail(emailInput)
    const registered = await this.authService.register(email, password)
    const user: WebSessionDto = {
      email,
      profile: this.sdk.getNewAccountWebProfile(),
      person: null,
    }
    const cookies = {
      accessToken: registered.token,
      refreshToken: registered.refreshToken,
      identity: this.serializeIdentity(user),
    }
    return { cookies, user }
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
