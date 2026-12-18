import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  Inject,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import type { Sdk } from 'atempo-sdk'
import {
  ApiBody,
  ApiCreatedResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import * as apiDocs from './auth-api-docs'
import { AuthService } from './auth.service'
import { InvitationLoginRequestDto, LoginRequestDto } from './login-request.dto'
import { LoginResponseDto } from './login-response.dto'
import { LogoutRequestDto } from './logout-request.dto'
import { LogoutResponseDto } from './logout-response.dto'
import { MeResponseDto } from './me-response.dto'
import { RefreshRequestDto } from './refresh-request.dto'
import { RefreshResponseDto } from './refresh-response.dto'
import { RegisterRequestDto } from './register-request.dto'
import { RegisterResponseDto } from './register-response.dto'
import { CheckInSessionDto, WebSessionDto } from './web-session.dto'
import { WebSessionService } from './web-session.service'
import {
  accessCookieName,
  authCookieOptions,
  clearAuthCookies,
  refreshCookieName,
  signupRecoveryCookieName,
  readCookie,
  setAuthCookies,
} from '../shared/cookies'
import { isWebOrigin, rejectForeignOrigin } from './web-origin'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { unwrapSdk } from '../contract/map-app-error'
import { PersonResponseDto, toPersonJson } from '../person/person-response.dto'

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly webSessionService: WebSessionService,
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
  ) {}

  @Get('signup-capabilities')
  signupCapabilities(@Res({ passthrough: true }) response: Response): {
    recoveryProof: boolean
  } {
    response.setHeader('Cache-Control', 'no-store')
    return { recoveryProof: true }
  }

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation(apiDocs.registerOperation)
  @ApiHeader(apiDocs.registerIdempotencyHeader)
  @ApiBody({ type: RegisterRequestDto })
  @ApiCreatedResponse({ type: RegisterResponseDto })
  @ApiResponse(apiDocs.registerBadRequestResponse)
  @ApiResponse(apiDocs.registerConflictResponse)
  @ApiResponse(apiDocs.registerUnavailableResponse)
  async register(
    @Body() body: RegisterRequestDto,
    @Headers('origin') origin: string | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<RegisterResponseDto | WebSessionDto> {
    rejectForeignOrigin(origin)
    if (isWebOrigin(origin)) {
      response.setHeader('Cache-Control', 'no-store')
      const result = await this.webSessionService.register(
        body.email,
        body.password,
        idempotencyKey,
      )
      if (result.recoveryProof)
        response.setHeader('X-Signup-Recovery-Proof', result.recoveryProof)
      setAuthCookies(response, request, result.cookies)
      return result.user
    }
    return this.authService.register(body.email, body.password)
  }

  @Post('invitations/register')
  @HttpCode(HttpStatus.CREATED)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Crea la cuenta Auth0 del invitado' })
  @ApiBody({ type: RegisterRequestDto })
  @ApiCreatedResponse({
    description: 'Cuenta creada. Requiere verificar el correo en Auth0.',
  })
  @ApiConflictResponse({ description: 'El email ya existe' })
  @ApiResponse(apiDocs.auth0UnavailableResponse)
  async registerInvitationAccount(
    @Body() body: RegisterRequestDto,
    @Headers('origin') origin: string | undefined,
  ): Promise<void> {
    rejectForeignOrigin(origin)
    await this.authService.registerInvitationAccount(body.email, body.password)
  }

  @Post('invitations/login')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Canjea una invitación y abre la sesión web' })
  @ApiBody({ type: InvitationLoginRequestDto })
  @ApiOkResponse({ type: PersonResponseDto })
  @ApiForbiddenResponse({ description: 'Origen web no permitido' })
  @ApiUnauthorizedResponse({ description: 'Credenciales no válidas' })
  @ApiResponse(apiDocs.auth0UnavailableResponse)
  async loginForInvitation(
    @Body() body: InvitationLoginRequestDto,
    @Headers('origin') origin: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PersonResponseDto> {
    if (!isWebOrigin(origin)) {
      throw new ForbiddenException({ code: 'WEB_ORIGIN_NOT_ALLOWED' })
    }
    const cookies = await this.webSessionService.loginForInvitation(
      body.email,
      body.password,
    )
    const email = await this.authService.requireEmailOwnership(
      `Bearer ${cookies.accessToken}`,
    )
    const person = unwrapSdk(
      await this.sdk.redeemPersonInvitation({
        token: body.token,
        actorEmail: email,
      }),
    )
    setAuthCookies(response, request, cookies)
    return toPersonJson(person)
  }

  @Post('signup-recovery')
  @HttpCode(HttpStatus.OK)
  async recoverSignup(
    @Body() body: LoginRequestDto,
    @Headers('origin') origin: string | undefined,
    @Headers('x-signup-recovery-proof') proof: string | undefined,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<WebSessionDto> {
    rejectForeignOrigin(origin)
    if (!isWebOrigin(origin))
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS' })
    response.setHeader('Cache-Control', 'no-store')
    const result = await this.webSessionService.recoverSignup(
      body.email,
      body.password,
      proof,
      key,
    )
    setAuthCookies(response, request, result.cookies)
    return result.user
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation(apiDocs.logoutOperation)
  @ApiBody({ type: LogoutRequestDto, required: false })
  @ApiOkResponse({ type: LogoutResponseDto })
  @ApiUnauthorizedResponse({ description: 'Refresh Token ausente o no válido' })
  async logout(
    @Body() body: LogoutRequestDto,
    @Headers('origin') origin: string | undefined,
    @Headers('cookie') cookieHeader: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LogoutResponseDto> {
    rejectForeignOrigin(origin)
    if (isWebOrigin(origin)) {
      response.setHeader('Cache-Control', 'no-store')
      const refreshToken = readCookie(cookieHeader, refreshCookieName)
      await this.webSessionService.revoke(refreshToken)
      clearAuthCookies(response, request)
      return { success: true }
    }
    return this.authService.logout(this.readBodyRefreshToken(body))
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation(apiDocs.refreshOperation)
  @ApiBody({ type: RefreshRequestDto, required: false })
  @ApiOkResponse({ type: RefreshResponseDto })
  @ApiUnauthorizedResponse({ description: 'Refresh Token inválido o expirado' })
  @ApiResponse(apiDocs.auth0UnavailableResponse)
  async refresh(
    @Body() body: RefreshRequestDto,
    @Headers('origin') origin: string | undefined,
    @Headers('cookie') cookieHeader: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<RefreshResponseDto | Record<string, never>> {
    rejectForeignOrigin(origin)
    if (isWebOrigin(origin)) {
      response.setHeader('Cache-Control', 'no-store')
      const refreshToken = readCookie(cookieHeader, refreshCookieName)
      if (refreshToken === undefined) {
        clearAuthCookies(response, request)
        throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS' })
      }
      try {
        const cookies = await this.webSessionService.refresh(
          refreshToken,
          (token) => {
            response.cookie(
              refreshCookieName,
              token,
              authCookieOptions(request),
            )
          },
          readCookie(cookieHeader, signupRecoveryCookieName),
        )
        setAuthCookies(response, request, cookies)
        return {}
      } catch (error) {
        if (error instanceof UnauthorizedException) {
          clearAuthCookies(response, request)
        }
        throw error
      }
    }
    return this.authService.refreshToken(this.readBodyRefreshToken(body))
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation(apiDocs.loginOperation)
  @ApiBody({ type: LoginRequestDto })
  @ApiOkResponse({ type: LoginResponseDto })
  @ApiUnauthorizedResponse({ description: 'Credenciales no válidas' })
  @ApiResponse(apiDocs.auth0UnavailableResponse)
  async login(
    @Body() body: LoginRequestDto,
    @Headers('origin') origin: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponseDto | WebSessionDto> {
    rejectForeignOrigin(origin)
    if (isWebOrigin(origin)) {
      response.setHeader('Cache-Control', 'no-store')
      const result = await this.webSessionService.login(
        body.email,
        body.password,
      )
      setAuthCookies(response, request, result.cookies)
      return result.user
    }
    return this.authService.login(body.email, body.password)
  }

  @Get('me')
  @ApiOperation(apiDocs.meOperation)
  @ApiHeader(apiDocs.authorizationHeader)
  @ApiOkResponse({ type: MeResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Access Token ausente o inválido, o cuenta sin perfil web',
  })
  async me(
    @Headers('authorization') authorization: string | undefined,
    @Headers('cookie') cookieHeader: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MeResponseDto | WebSessionDto> {
    const accessToken = readCookie(cookieHeader, accessCookieName)
    // La cabecera manda sobre la cookie; sin ninguna, el servicio responde 401.
    if (authorization || accessToken === undefined) {
      return this.authService.getAuthenticatedUser(authorization, 'hidePerson')
    }
    response.setHeader('Cache-Control', 'no-store')
    const session = await this.webSessionService.getWebIdentity(accessToken)
    if (session === null) {
      // Durante el alta, la cookie ya es válida y la persona se crea después.
      throw new UnauthorizedException({ code: 'WEB_PROFILE_UNAVAILABLE' })
    }
    return session
  }

  @Post('check-in-session')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verifica la sesión web del alumno para fichar' })
  @ApiOkResponse({ type: CheckInSessionDto })
  @ApiUnauthorizedResponse({ description: 'Cookie ausente o no válida' })
  @ApiForbiddenResponse({ description: 'Origen o perfil no permitido' })
  @ApiResponse({ status: 503, description: 'Verificación no disponible' })
  async checkInSession(
    @Headers('cookie') cookieHeader: string | undefined,
    @Headers('origin') origin: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CheckInSessionDto> {
    response.setHeader('Cache-Control', 'no-store')
    if (!isWebOrigin(origin)) {
      throw new ForbiddenException({ code: 'WEB_ORIGIN_NOT_ALLOWED' })
    }
    const accessToken = readCookie(cookieHeader, accessCookieName)
    if (accessToken === undefined) {
      throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
    }
    const email = await this.authService.getCheckInStudentEmail(
      `Bearer ${accessToken}`,
    )
    return {
      email,
      profile: 'student',
      person: null,
      ...((await this.webSessionService.isDemoStudent(email))
        ? { demoStudent: true }
        : {}),
    }
  }

  private readBodyRefreshToken(body?: { refreshToken?: string }): string {
    if (typeof body?.refreshToken === 'string' && body.refreshToken) {
      return body.refreshToken
    }
    throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS' })
  }
}
