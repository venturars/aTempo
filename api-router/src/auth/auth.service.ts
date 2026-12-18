import {
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import type { Person, Sdk } from 'atempo-sdk'
import { MOCK_ROSTER } from '../attendance/mock-roster.token'
import { readBearerToken } from '../shared/bearer-token'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { toPersonJson } from '../person/person-response.dto'
import {
  assertAfterAuthAvailable,
  readAfterAuthResult,
} from './after-auth-result'
import {
  IdentityProvider,
  SignupNotCreated,
  SignupPasswordRejected,
  type SignupRecoveryClaims,
  type VerifiedIdentity,
} from './identity-provider'
import { LoginResponseDto } from './login-response.dto'
import { LogoutResponseDto } from './logout-response.dto'
import { MeResponseDto } from './me-response.dto'
import { RefreshResponseDto } from './refresh-response.dto'
import { RegisterResponseDto } from './register-response.dto'
import type { RegistrationProgress } from './signup-retry'

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name)

  constructor(
    private readonly identityProvider: IdentityProvider,
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
    @Optional() @Inject(MOCK_ROSTER) private readonly mockRoster?: unknown,
  ) {}

  get usesMockIdentity(): boolean {
    return this.mockRoster !== undefined
  }

  async register(
    email: string,
    password: string,
    progress?: RegistrationProgress,
    verifyIdentity = false,
  ): Promise<RegisterResponseDto> {
    const confirmedUserId = progress?.confirmedUserId
    let userId = confirmedUserId
    if (userId === undefined) {
      try {
        userId = (await this.identityProvider.signUp({ email, password }))
          .userId
      } catch (error) {
        if (
          error instanceof SignupPasswordRejected ||
          error instanceof SignupNotCreated
        )
          await progress?.onSignupNotCreated()
        throw error
      }
    }
    if (confirmedUserId === undefined) await progress?.onAccountCreated(userId)

    // afterAuth se ejecuta en login, tras el alta en Auth0.
    const { accessToken, refreshToken } = await this.login(email, password)
    if (refreshToken === undefined) {
      throw new ServiceUnavailableException({
        code: 'AUTH_PROVIDER_INVALID_RESPONSE',
      })
    }

    if (verifyIdentity || confirmedUserId !== undefined) {
      const accountId = await this.identityProvider.verifyAccountId(accessToken)
      const identity =
        await this.identityProvider.verifyAccessToken(accessToken)
      if (
        accountId !== userId ||
        this.sdk.normalizeEmail(identity.email) !==
          this.sdk.normalizeEmail(email)
      ) {
        throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS' })
      }
    }

    return { userId, token: accessToken, refreshToken }
  }

  async registerInvitationAccount(
    email: string,
    password: string,
  ): Promise<void> {
    await this.identityProvider.signUp({
      email: this.sdk.normalizeEmail(email),
      password,
    })
  }

  createSignupRecoveryProof(claims: SignupRecoveryClaims): string {
    return this.identityProvider.createSignupRecoveryProof(claims)
  }

  readSignupRecoveryProof(
    proof: string | undefined,
    email: string,
    key: string | undefined,
    allowExpired?: boolean,
  ): string {
    return this.identityProvider.readSignupRecoveryProof(
      proof,
      email,
      key,
      allowExpired,
    )
  }

  async logout(refreshToken: string): Promise<LogoutResponseDto> {
    await this.identityProvider.revokeRefreshToken(refreshToken)
    return { success: true }
  }

  async refreshToken(refreshToken: string): Promise<RefreshResponseDto> {
    const tokens = await this.identityProvider.renewTokens(refreshToken)
    return { token: tokens.accessToken, refreshToken: tokens.refreshToken }
  }

  async login(email: string, password: string): Promise<LoginResponseDto> {
    const tokens = await this.identityProvider.exchangeCredentials({
      email,
      password,
    })
    const identity = await this.verifyAccessToken(
      `Bearer ${tokens.accessToken}`,
    )
    if (identity.emailVerified) await this.findPersonAfterAuth(identity.email)
    return tokens
  }

  exchangeInvitationCredentials(
    email: string,
    password: string,
  ): Promise<LoginResponseDto> {
    return this.identityProvider.exchangeCredentials({ email, password })
  }

  // Valida el JWT sin consultar el directorio.
  async verifyAccessToken(authorization?: string): Promise<VerifiedIdentity> {
    const token = readBearerToken(authorization)
    if (token === undefined) {
      throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
    }
    return this.identityProvider.verifyAccessToken(token)
  }

  async verifyAccountId(authorization?: string): Promise<string> {
    const token = authorization?.match(/^Bearer\s+([^\s]+)$/i)?.[1]
    if (token === undefined)
      throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
    return this.identityProvider.verifyAccountId(token)
  }

  async requireEmailOwnership(authorization?: string): Promise<string> {
    const { email, emailVerified } = await this.verifyAccessToken(authorization)
    if (!emailVerified) {
      throw new ForbiddenException({ code: 'FORBIDDEN' })
    }
    return email
  }

  async getAuthenticatedUser(
    authorization?: string,
    unverifiedEmail: 'allow' | 'hidePerson' | 'reject' = 'hidePerson',
  ): Promise<MeResponseDto> {
    const identity = await this.verifyAccessToken(authorization)
    if (!identity.emailVerified && unverifiedEmail === 'reject') {
      throw new ForbiddenException({ code: 'FORBIDDEN' })
    }
    if (!identity.emailVerified && unverifiedEmail === 'allow') {
      const person = await this.findPersonAfterAuth(identity.email, false)
      return { email: identity.email, person: person === null ? null : toPersonJson(person) }
    }
    return this.resolveAuthenticatedUser(identity)
  }

  async resolveAuthenticatedUser({
    email,
    emailVerified,
  }: VerifiedIdentity): Promise<MeResponseDto> {
    if (!emailVerified) return { email, person: null }

    const person = await this.findPersonAfterAuth(email)
    let demoAccount = false
    if (
      emailVerified &&
      this.sdk.usesPersistentDirectory === false &&
      person === null &&
      this.sdk.findDemoWebProfile(email) !== undefined
    ) {
      const existing = await this.sdk.hasDirectoryPerson({ email })
      if (!existing.ok) {
        throw new ServiceUnavailableException({
          code: 'POSTGRES_API_UNAVAILABLE',
        })
      }
      demoAccount = !existing.value
    }
    return {
      email,
      person: person === null ? null : toPersonJson(person),
      ...(demoAccount ? { demoAccount: true } : {}),
    }
  }

  async getCheckInEmail(authorization?: string): Promise<string> {
    const email = await this.requireEmailOwnership(authorization)
    const result = await this.sdk.getAuthenticatedEmail({ email })
    assertAfterAuthAvailable(result, this.logger)
    return email
  }

  async getDirectoryEmail(authorization?: string): Promise<string> {
    return this.requireEmailOwnership(authorization)
  }

  async getCheckInStudentEmail(authorization: string): Promise<string> {
    if (!this.usesMockIdentity) {
      const email = await this.requireEmailOwnership(authorization)
      const scope = await this.sdk.getAttendanceScope({ actorEmail: email, role: 'student' })
      assertAfterAuthAvailable(scope, this.logger)
      if (!scope.ok) throw new ForbiddenException({ code: 'CHECK_IN_STUDENT_REQUIRED' })
      return scope.value.actor.email
    }
    const verified = await this.verifyAccessToken(authorization)
    if (!verified.emailVerified)
      throw new ForbiddenException({ code: 'FORBIDDEN' })
    const email = this.sdk.normalizeEmail(verified.email)
    const health = await this.sdk.getAuthenticatedEmail({ email })
    assertAfterAuthAvailable(health, this.logger)
    const identity = await this.resolveAuthenticatedUser(verified)
    const isStudent = this.sdk.usesPersistentDirectory
      ? identity.person?.roles.includes('student')
      : identity.demoAccount === true &&
        this.sdk.findDemoWebProfile(email) === 'student'
    if (!isStudent) {
      throw new ForbiddenException({ code: 'CHECK_IN_STUDENT_REQUIRED' })
    }
    return email
  }

  // Solo con correo verificado por el servidor se activa la ficha pendiente.
  private async findPersonAfterAuth(
    email: string,
    emailVerified = true,
  ): Promise<Person | null> {
    const activates = emailVerified && this.sdk.usesPersistentDirectory === true
    const result = activates
      ? await this.sdk.activateVerifiedPerson({ email })
      : await this.sdk.afterAuth({ email })
    return readAfterAuthResult(result, this.logger)
  }
}
