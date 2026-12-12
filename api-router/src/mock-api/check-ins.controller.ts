import { Body, Controller, Headers, Post, Res } from '@nestjs/common'
import type { Response } from 'express'
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'
import { AuthService } from '../auth/auth.service'
import { conflict, ContractException } from '../contract/contract-exception'
import {
  accessCookieName,
  configuredWebOrigin,
  readCookie,
} from '../shared/cookies'
import { AttendanceRecordDto, CheckInRequestDto } from './dto'
import { MockApiService } from './mock-api.service'

// A diferencia del resto del mock, aquí hace falta saber quién es el alumno: el token se valida
// con Auth0 y su correo identifica al alumno. Vale el Bearer de Electron o la cookie de la web.
@ApiTags('check-ins (mock)')
@ApiBearerAuth()
@Controller('check-ins')
export class CheckInsController {
  constructor(
    private readonly mockApi: MockApiService,
    private readonly authService: AuthService,
  ) {}

  @Post()
  @ApiOperation({
    summary: 'Registra la llegada del alumno con el código del QR',
  })
  @ApiCreatedResponse({
    type: AttendanceRecordDto,
    description: 'Llegada nueva',
  })
  @ApiOkResponse({
    type: AttendanceRecordDto,
    description: 'Ya estaba registrado',
  })
  async checkIn(
    @Body() body: CheckInRequestDto,
    @Headers('authorization') authorization: string | undefined,
    @Headers('cookie') cookieHeader: string | undefined,
    @Headers('origin') origin: string | undefined,
    @Headers('x-atempo-expected-student') expectedStudent: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AttendanceRecordDto> {
    const user = await this.authService.getAuthenticatedUser(
      this.bearerOf(authorization, cookieHeader, origin),
    )
    const hasWebPrecondition = !authorization && expectedStudent !== undefined
    if (
      hasWebPrecondition &&
      expectedStudent !== encodeURIComponent(user.email.trim().toLowerCase())
    ) {
      throw conflict('WEB_SESSION_CHANGED', 'La sesión web ha cambiado.')
    }
    const { record, created, sessionId, sessionDate } =
      await this.mockApi.checkIn(user.email, body.code)
    if (hasWebPrecondition) {
      response.setHeader(
        'X-Atempo-CheckIn-Session',
        encodeURIComponent(sessionId),
      )
      response.setHeader('X-Atempo-CheckIn-Date', sessionDate)
    }
    response.status(created ? 201 : 200)
    return record
  }

  private bearerOf(
    authorization: string | undefined,
    cookieHeader: string | undefined,
    origin: string | undefined,
  ): string {
    if (authorization !== undefined && authorization.length > 0) {
      return authorization
    }
    const accessToken = readCookie(cookieHeader, accessCookieName)
    if (accessToken === undefined) {
      throw new ContractException(
        401,
        'Unauthorized',
        'UNAUTHENTICATED',
        'La sesión no es válida o ha caducado.',
      )
    }
    // La cookie viaja sola en cualquier petición del navegador: solo vale desde la web (CSRF).
    if (origin !== configuredWebOrigin()) {
      throw new ContractException(
        403,
        'Forbidden',
        'WEB_ORIGIN_NOT_ALLOWED',
        'La petición no viene de la web de aTempo.',
      )
    }
    return `Bearer ${accessToken}`
  }
}
