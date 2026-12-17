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
import { AttendanceService } from './attendance.service'

// A diferencia del resto de las rutas de asistencia, aquí hace falta saber quién es el alumno: el token se valida
// con Auth0 y su correo identifica al alumno. Vale el Bearer de Electron o la cookie de la web.
@ApiTags('check-ins')
@ApiBearerAuth()
@Controller('check-ins')
export class CheckInsController {
  constructor(
    private readonly attendance: AttendanceService,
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
    @Headers('x-atempo-expected-student') expectedStudent: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AttendanceRecordDto> {
    const expectedEmail = body.expected_email
    const hasHeaderPrecondition =
      expectedStudent !== undefined &&
      (!authorization || expectedEmail !== undefined)
    const bearer =
      expectedEmail === undefined
        ? authorization || this.cookieBearer(cookieHeader, origin)
        : this.cookieBearer(cookieHeader, origin)
    const email = this.attendance.usesMockRoster
      ? expectedEmail === undefined
        ? await this.authService.getCheckInEmail(bearer)
        : await this.authService.getCheckInStudentEmail(bearer)
      : (await this.authService.requireEmailOwnership(bearer))
          .trim()
          .toLowerCase()
    if (
      hasHeaderPrecondition &&
      expectedStudent !== encodeURIComponent(email.trim().toLowerCase())
    ) {
      throw conflict('WEB_SESSION_CHANGED', 'La sesión web ha cambiado.')
    }
    if (expectedEmail !== undefined) {
      this.assertExpectedEmail(expectedEmail, email)
    }
    const result = await this.attendance.checkIn(
      email,
      body.code,
      body.attempt_id,
      body.session_id,
      body.method,
    )
    if (
      !this.attendance.usesMockRoster ||
      hasHeaderPrecondition ||
      expectedEmail !== undefined
    ) {
      this.setCheckInSessionHeaders(response, result)
    }
    const { created, record } = result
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
    @Res({ passthrough: true }) response: Response,
  ): Promise<CheckInReceiptDto> {
    const bearer = this.cookieBearer(cookieHeader, origin)
    const email = this.attendance.usesMockRoster
      ? await this.authService.getCheckInStudentEmail(bearer)
      : (await this.authService.requireEmailOwnership(bearer))
          .trim()
          .toLowerCase()
    this.assertExpectedEmail(body.expected_email, email)
    const result = await this.attendance.getCheckInReceipt(
      email,
      body.attempt_id,
      body.session_id,
    )
    this.setCheckInSessionHeaders(response, result)
    return result.receipt
  }

  private setCheckInSessionHeaders(
    response: Response,
    { sessionId, sessionDate }: { sessionId: string; sessionDate: string },
  ): void {
    response.setHeader(
      'X-Atempo-CheckIn-Session',
      encodeURIComponent(sessionId),
    )
    response.setHeader('X-Atempo-CheckIn-Date', sessionDate)
  }

  private assertExpectedEmail(expectedEmail: string, email: string): void {
    if (expectedEmail !== email) {
      throw conflict(
        'CHECK_IN_SESSION_CHANGED',
        'La cuenta de la sesión cambió.',
      )
    }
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
