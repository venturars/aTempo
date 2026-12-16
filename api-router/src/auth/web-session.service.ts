import { Inject, Injectable, UnauthorizedException } from '@nestjs/common'
import type { Sdk } from 'atempo-sdk'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { AuthService } from './auth.service'
import { SignupRetry } from './signup-retry'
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
    private readonly signupRetry: SignupRetry,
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
    const verified = await this.authService.getAuthenticatedUser(
      `Bearer ${accessToken}`,
    )
    if (
      verified.person === null &&
      this.sdk.findDemoWebProfile(verified.email) === undefined
    ) {
      return null
    }
    return {
      ...this.sessionFromVerifiedEmail(verified.email, verified.person),
      person: verified.person,
    }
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
  ): WebIdentity {
    const normalized = this.sdk.normalizeEmail(email)
    const profile = this.sdk.findWebProfile({
      email: normalized,
      person,
    })
    if (profile === undefined) {
      throw this.invalidCredentials()
    }
    return { email: normalized, profile }
  }

  // Al renovar, la demo no consulta postgres; un admin real necesita su persona para el perfil.
  private async sessionFromAccessToken(
    accessToken: string,
  ): Promise<WebIdentity> {
    const authorization = `Bearer ${accessToken}`
    const { email } = await this.authService.verifyAccessToken(authorization)
    if (this.sdk.findDemoWebProfile(email) !== undefined) {
      return this.sessionFromVerifiedEmail(email, null)
    }
    const verified = await this.authService.getAuthenticatedUser(authorization)
    return this.sessionFromVerifiedEmail(verified.email, verified.person)
  }

  // Crear cuenta en la web es el alta de una organización: quien se registra será su admin.
  // La persona aún no existe; la crea POST /organizations justo después (#238).
  async register(
    emailInput: string,
    password: string,
    retryTicket: string | undefined,
    rememberRetry: (ticket: string) => void,
  ): Promise<OpenedWebSession> {
    const email = this.sdk.normalizeEmail(emailInput)
    let createdUserId: string | undefined
    const registered = await this.authService
      .register(email, password, {
        confirmedUserId: this.signupRetry.read(email, retryTicket),
        onAccountCreated(userId) {
          createdUserId = userId
        },
      })
      .catch((error: unknown) => {
        if (createdUserId !== undefined) {
          rememberRetry(this.signupRetry.issue(email, createdUserId))
        }
        throw error
      })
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
