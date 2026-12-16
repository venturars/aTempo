import {
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import type { Sdk } from 'atempo-sdk'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { AuthService } from './auth.service'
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

  async loginForInvitation(
    emailInput: string,
    password: string,
  ): Promise<WebCookies> {
    const email = this.sdk.normalizeEmail(emailInput)
    const { accessToken, refreshToken } = await this.authService.login(
      email,
      password,
    )
    try {
      const verified = await this.authService.verifyAccessToken(
        `Bearer ${accessToken}`,
      )
      if (this.sdk.normalizeEmail(verified.email) !== email)
        throw this.invalidCredentials()
    } catch (error) {
      await this.revoke(refreshToken)
      throw error
    }

    return {
      accessToken,
      refreshToken,
      identity: JSON.stringify({ email, profile: null }),
    }
  }

  async getWebSession(accessToken: string): Promise<WebSessionDto | null> {
    const verified = await this.authService.getAuthenticatedUser(
      `Bearer ${accessToken}`,
    )
    if (
      verified.person === null &&
      (await this.hasDirectoryPerson(verified.email))
    ) {
      return null
    }
    if (
      verified.person === null &&
      (this.sdk.usesPersistentDirectory ||
        this.sdk.findDemoWebProfile(verified.email) === undefined)
    ) {
      return null
    }
    return {
      ...this.sessionFromVerifiedEmail(verified.email, verified.person),
      person: verified.person,
    }
  }

  // Renueva los tokens y vuelve a decidir el perfil de la cuenta.
  async refresh(
    refreshToken: string,
    preserveRotatedRefresh: (token: string) => void,
  ): Promise<WebCookies> {
    const renewed = await this.authService.refreshToken(refreshToken)
    let session: WebIdentity
    try {
      session = await this.sessionFromAccessToken(renewed.token)
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        preserveRotatedRefresh(renewed.refreshToken)
      }
      throw error
    }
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
      allowDemo: !this.sdk.usesPersistentDirectory,
    })
    if (profile === undefined) {
      throw this.invalidCredentials()
    }
    return { email: normalized, profile }
  }

  // Al renovar, el perfil de una cuenta real se resuelve con su ficha activa.
  private async sessionFromAccessToken(
    accessToken: string,
  ): Promise<WebIdentity> {
    const authorization = `Bearer ${accessToken}`
    const verified = await this.authService.getAuthenticatedUser(authorization)
    if (
      verified.person === null &&
      (await this.hasDirectoryPerson(verified.email))
    ) {
      throw this.invalidCredentials()
    }
    return this.sessionFromVerifiedEmail(verified.email, verified.person)
  }

  private async hasDirectoryPerson(email: string): Promise<boolean> {
    const result = await this.sdk.hasDirectoryPerson({ email })
    if (!result.ok)
      throw new ServiceUnavailableException({
        code: 'POSTGRES_API_UNAVAILABLE',
      })
    return result.value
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
