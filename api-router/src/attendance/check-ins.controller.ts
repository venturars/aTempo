import {
  Body,
  Controller,
  Header,
  Headers,
  HttpCode,
  Post,
  Res,
  UseGuards,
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
import { conflict } from '../contract/contract-exception'
import {
  AttendanceRecordDto,
  CheckInReceiptDto,
  CheckInReceiptRequestDto,
  CheckInRequestDto,
} from './dto'
import { BearerGuard } from '../shared/bearer.guard'
import { checkInCookieBearer, DemoCheckInGuard } from './demo-attendance.guard'
import { AttendanceService } from './attendance.service'

// El correo verificado identifica al alumno en el roster de demostración.
@ApiTags('check-ins')
@ApiBearerAuth()
@UseGuards(BearerGuard, DemoCheckInGuard)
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
        ? (authorization ?? checkInCookieBearer(cookieHeader, origin))
        : checkInCookieBearer(cookieHeader, origin)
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
    const bearer = checkInCookieBearer(cookieHeader, origin)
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
}
