import {
  Inject,
  Injectable,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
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

  async login(
    emailInput: string,
    password: string,
    previousRefresh?: string,
  ): Promise<OpenedWebSession> {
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
      if (tokens.refreshToken !== previousRefresh)
        await this.revoke(tokens.refreshToken)
      throw error
    }
  }

  async loginForInvitation(
    emailInput: string,
    password: string,
    previousRefresh: string | undefined,
  ): Promise<WebCookies> {
    const email = this.sdk.normalizeEmail(emailInput)
    const { accessToken, refreshToken } =
      await this.authService.exchangeInvitationCredentials(email, password)
    try {
      const verified = await this.authService.verifyAccessToken(
        `Bearer ${accessToken}`,
      )
      if (this.sdk.normalizeEmail(verified.email) !== email)
        throw this.invalidCredentials()
    } catch (error) {
      if (refreshToken !== previousRefresh) await this.revoke(refreshToken)
      throw error
    }

    if (refreshToken !== previousRefresh) await this.revoke(previousRefresh)
    return {
      accessToken,
      refreshToken,
      identity: JSON.stringify({ email, profile: null }),
    }
  }

  async getWebSession(accessToken: string): Promise<WebSessionDto | null> {
    const verifiedIdentity = await this.authService.verifyAccessToken(
      `Bearer ${accessToken}`,
    )
    if (!verifiedIdentity.emailVerified) {
      if (this.sdk.usesPersistentDirectory === true) {
        throw new ForbiddenException({ code: 'FORBIDDEN' })
      }
      return null
    }
    const { email, person } =
      await this.authService.resolveAuthenticatedUser(verifiedIdentity)
    if (
      person === null &&
      (this.sdk.usesPersistentDirectory !== false ||
        this.sdk.findDemoWebProfile(email) === undefined ||
        (await this.hasDirectoryPerson(email)))
    ) {
      return null
    }
    const identity = this.sessionFromVerifiedEmail(email, person)
    return {
      ...identity,
      person,
      ...(person === null && identity.profile === 'student'
        ? { demoStudent: true }
        : {}),
    }
  }

  async getWebIdentity(
    accessToken: string,
  ): Promise<WebSessionDto | MeResponseDto | null> {
    const identity = await this.authService.verifyAccessToken(
      `Bearer ${accessToken}`,
    )
    if (!identity.emailVerified) {
      return this.sdk.usesPersistentDirectory === true
        ? { email: identity.email, person: null }
        : null
    }
    return this.getWebSession(accessToken)
  }

  async isDemoStudent(email: string): Promise<boolean> {
    return (
      this.sdk.usesPersistentDirectory === false &&
      this.sdk.findDemoWebProfile(email) === 'student' &&
      !(await this.hasDirectoryPerson(email))
    )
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
      allowDemo: this.sdk.usesPersistentDirectory === false,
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
    const session = await this.getWebSession(accessToken)
    if (session === null) throw this.invalidCredentials()
    return session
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
