import { Body, Controller, Headers, Post, Res } from '@nestjs/common'
import type { Response } from 'express'
import {
  ApiBearerAuth,
  ApiConflictResponse,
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
  @ApiConflictResponse({ description: 'Cambió la cuenta de la sesión web' })
  async checkIn(
    @Body() body: CheckInRequestDto,
    @Headers('authorization') authorization: string | undefined,
    @Headers('cookie') cookieHeader: string | undefined,
    @Headers('origin') origin: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AttendanceRecordDto> {
    const expectedEmail = body.expected_email
    const email =
      expectedEmail === undefined
        ? await this.authService.getCheckInEmail(
            authorization || this.cookieBearer(cookieHeader, origin),
          )
        : await this.authService.getCheckInStudentEmail(
            this.cookieBearer(cookieHeader, origin),
          )
    if (expectedEmail !== undefined && expectedEmail !== email) {
      throw conflict(
        'CHECK_IN_SESSION_CHANGED',
        'La cuenta de la sesión cambió.',
      )
    }
    const { record, created } = await this.mockApi.checkIn(email, body.code)
    response.status(created ? 201 : 200)
    return record
  }

  private cookieBearer(
    cookieHeader: string | undefined,
    origin: string | undefined,
  ): string {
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
