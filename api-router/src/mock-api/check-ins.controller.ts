import {
  Body,
  Controller,
  Header,
  Headers,
  HttpCode,
  Post,
  Res,
} from '@nestjs/common'
import type { Response } from 'express'
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiNotFoundResponse,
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
import {
  AttendanceRecordDto,
  CheckInReceiptDto,
  CheckInReceiptRequestDto,
  CheckInRequestDto,
} from './dto'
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
        : await this.webStudentEmail(expectedEmail, cookieHeader, origin)
    const { record, created } = await this.mockApi.checkIn(
      email,
      body.code,
      body.attempt_id,
    )
    response.status(created ? 201 : 200)
    // Una corrección del profesor puede contener su identidad o datos de terceros.
    return {
      studentId: record.studentId,
      name: record.name,
      status: record.status,
      checkedInAt: record.checkedInAt,
      updatedAt: record.updatedAt,
      updatedBy:
        record.updatedBy === record.studentId ? record.updatedBy : null,
      reason: null,
    }
  }

  @Post('receipt')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Recupera la llegada confirmada de un intento del alumno',
  })
  @ApiOkResponse({ type: CheckInReceiptDto })
  @ApiNotFoundResponse({ description: 'No hay recibo para este intento' })
  async getCheckInReceipt(
    @Body() body: CheckInReceiptRequestDto,
    @Headers('cookie') cookieHeader: string | undefined,
    @Headers('origin') origin: string | undefined,
  ): Promise<CheckInReceiptDto> {
    const email = await this.webStudentEmail(
      body.expected_email,
      cookieHeader,
      origin,
    )
    return this.mockApi.getCheckInReceipt(
      email,
      body.attempt_id,
      body.session_id,
    )
  }

  private async webStudentEmail(
    expectedEmail: string,
    cookieHeader: string | undefined,
    origin: string | undefined,
  ): Promise<string> {
    const email = await this.authService.getCheckInStudentEmail(
      this.cookieBearer(cookieHeader, origin),
    )
    if (expectedEmail !== email) {
      throw conflict(
        'CHECK_IN_SESSION_CHANGED',
        'La cuenta de la sesión cambió.',
      )
    }
    return email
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
