import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import type { Person, Sdk } from 'atempo-sdk'
import { readBearerToken } from '../shared/bearer-token'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { toPersonJson } from '../person/person-response.dto'
import {
  assertAfterAuthAvailable,
  readAfterAuthResult,
} from './after-auth-result'
import { IdentityProvider, type VerifiedIdentity } from './identity-provider'
import { LoginResponseDto } from './login-response.dto'
import { LogoutResponseDto } from './logout-response.dto'
import { MeResponseDto } from './me-response.dto'
import { RefreshResponseDto } from './refresh-response.dto'
import { RegisterResponseDto } from './register-response.dto'

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name)

  constructor(
    private readonly identityProvider: IdentityProvider,
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
  ) {}

  async register(
    email: string,
    password: string,
  ): Promise<RegisterResponseDto> {
    const { userId } = await this.identityProvider.signUp({ email, password })

    // afterAuth se ejecuta en login, tras el alta en Auth0.
    const { accessToken, refreshToken } = await this.login(email, password)
    if (refreshToken === undefined) {
      throw new ServiceUnavailableException({
        code: 'AUTH_PROVIDER_INVALID_RESPONSE',
      })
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

  async requireEmailOwnership(authorization?: string): Promise<string> {
    const { email, emailVerified } = await this.verifyAccessToken(authorization)
    if (!emailVerified) {
      throw new ForbiddenException({ code: 'FORBIDDEN' })
    }
    return email
  }

  async getAuthenticatedUser(authorization?: string): Promise<MeResponseDto> {
    return this.resolveAuthenticatedUser(
      await this.verifyAccessToken(authorization),
    )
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
    if (this.sdk.usesPersistentDirectory) {
      return this.requireEmailOwnership(authorization)
    }
    return (await this.verifyAccessToken(authorization)).email
  }

  async getCheckInStudentEmail(authorization: string): Promise<string> {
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

  private async findPersonAfterAuth(email: string): Promise<Person | null> {
    const result = await this.sdk.afterAuth({ email })
    return readAfterAuthResult(result, this.logger)
  }
}
