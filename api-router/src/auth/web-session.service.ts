import {
  ConflictException,
  Inject,
  Injectable,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import type { Sdk } from 'atempo-sdk'
import { isUUID } from 'class-validator'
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
    return {
      cookies: {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        identity: this.serializeIdentity(user),
      },
      user,
    }
  }

  // Recover an interrupted organization signup with the account credentials.
  async recoverSignup(
    emailInput: string,
    password: string,
    proof: string | undefined,
    key: string | undefined,
  ): Promise<OpenedWebSession> {
    const email = this.sdk.normalizeEmail(emailInput)
    if (!key || !isUUID(key, '4')) throw this.invalidCredentials()
    const tokens = await this.authService.login(email, password)
    const authorization = `Bearer ${tokens.accessToken}`
    const verified = await this.authService.verifyAccessToken(authorization)
    const subject = await this.authService.verifyAccountId(authorization)
    const originalSubject = proof
      ? this.authService.readSignupRecoveryProof(proof, email, key, true)
      : subject
    if (
      subject !== originalSubject ||
      !verified.emailVerified ||
      this.sdk.normalizeEmail(verified.email) !== email ||
      !tokens.refreshToken?.trim()
    ) {
      throw this.invalidCredentials()
    }
    const { person } = await this.authService.resolveAuthenticatedUser(verified)
    if (person !== null)
      throw new ConflictException({ code: 'SIGNUP_ALREADY_LINKED' })
    const recoveryProof = this.authService.createSignupRecoveryProof({
      email,
      key,
      subject,
    })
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
        signupRecovery: JSON.stringify({ proof: recoveryProof, key }),
      },
      user,
    }
  }

  async loginForInvitation(
    emailInput: string,
    password: string,
  ): Promise<WebCookies> {
    const email = this.sdk.normalizeEmail(emailInput)
    const { accessToken, refreshToken } =
      await this.authService.exchangeInvitationCredentials(email, password)
    const verified = await this.authService.verifyAccessToken(`Bearer ${accessToken}`)
    if (!verified.emailVerified || this.sdk.normalizeEmail(verified.email) !== email)
      throw this.invalidCredentials()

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
    if (identity === undefined) return null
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
    signupRecovery?: string,
  ): Promise<WebCookies> {
    const renewed = await this.authService.refreshToken(refreshToken)
    let session: WebIdentity
    try {
      session = await this.sessionFromAccessToken(renewed.token, signupRecovery)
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
      person: person === null ? null : {
        roles: person.roles,
        invitationStatus: person.invitation_status,
      },
      allowDemo: this.authService.usesMockIdentity && this.sdk.usesPersistentDirectory === false,
    })
    return profile === undefined ? undefined : { email: normalized, profile }
  }

  // Al renovar, el perfil de una cuenta real se resuelve con su ficha activa.
  private async sessionFromAccessToken(
    accessToken: string,
    signupRecovery?: string,
  ): Promise<WebIdentity> {
    const authorization = `Bearer ${accessToken}`
    const identity = await this.authService.verifyAccessToken(authorization)
    if (!identity.emailVerified && this.sdk.usesPersistentDirectory) {
      return this.sessionFromSignupProof(
        authorization,
        identity.email,
        signupRecovery,
      )
    }
    const session = await this.getWebSession(accessToken)
    if (session !== null) return session
    if (signupRecovery) {
      return this.sessionFromSignupProof(
        authorization,
        identity.email,
        signupRecovery,
      )
    }
    throw this.invalidCredentials()
  }

  private async hasDirectoryPerson(email: string): Promise<boolean> {
    const result = await this.sdk.hasDirectoryPerson({ email })
    if (!result.ok)
      throw new ServiceUnavailableException({
        code: 'POSTGRES_API_UNAVAILABLE',
      })
    return result.value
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
