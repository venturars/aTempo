import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger'
import type { Response } from 'express'
import { AuthService } from '../auth/auth.service'
import { isWebOrigin } from '../auth/web-origin'
import {
  conflict,
  ContractException,
  validationFailed,
} from '../contract/contract-exception'
import { accessCookieName, readCookie } from '../shared/cookies'
import { NoticeDto, SubmitNoticeRequestDto } from './dto'
import { BearerGuard } from '../shared/bearer.guard'
import { DemoStudentAttendanceGuard } from './demo-attendance.guard'
import { AttendanceService } from './attendance.service'

// Vale el Bearer de Electron o la cookie de la web. El alumno sale del correo verificado.
@ApiTags('class notices (mock)')
@ApiBearerAuth()
@UseGuards(BearerGuard, DemoStudentAttendanceGuard)
@Controller('students/me/notices')
export class StudentNoticesController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly authService: AuthService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Guarda un aviso de retraso o ausencia' })
  @ApiCreatedResponse({ type: NoticeDto, description: 'Aviso nuevo' })
  @ApiOkResponse({
    type: NoticeDto,
    description: 'El aviso ya estaba guardado',
  })
  @ApiResponse({ status: 400, description: 'Aviso no válido' })
  @ApiResponse({ status: 401, description: 'Sesión ausente o no válida' })
  @ApiResponse({
    status: 403,
    description: 'Correo sin verificar u origen de la web no permitido',
  })
  @ApiResponse({ status: 404, description: 'Alumno no matriculado' })
  @ApiResponse({
    status: 409,
    description: 'Identificador usado o cambió la cuenta de la sesión web',
  })
  @ApiResponse({ status: 503, description: 'Servicio no disponible' })
  async submitNotice(
    @Body() body: SubmitNoticeRequestDto,
    @Headers('authorization') authorization: string | undefined,
    @Headers('cookie') cookieHeader: string | undefined,
    @Headers('origin') origin: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<NoticeDto> {
    response.setHeader('Cache-Control', 'no-store')
    // La cookie viaja sola en cualquier petición del navegador: solo vale desde la web (CSRF).
    const bearer =
      authorization ??
      this.cookieBearer(cookieHeader, () => isWebOrigin(origin))
    const email = await this.authService.requireEmailOwnership(bearer)
    if (!authorization && body.expected_email === undefined) {
      throw validationFailed([
        {
          field: 'expected_email',
          message: 'Falta el correo de la sesión web.',
        },
      ])
    }
    this.assertExpectedEmail(body.expected_email, email)
    const { notice, created } = await this.attendance.submitNotice(email, body)
    response.status(created ? 201 : 200)
    return notice
  }

  @Get()
  @ApiOperation({ summary: 'Lista los avisos del alumno autenticado' })
  @ApiOkResponse({
    type: NoticeDto,
    isArray: true,
    headers: {
      'X-Atempo-Student-Email': {
        description:
          'Correo verificado codificado para las peticiones web con cookie',
        schema: { type: 'string' },
      },
    },
  })
  @ApiResponse({ status: 401, description: 'Sesión ausente o no válida' })
  @ApiResponse({
    status: 403,
    description: 'Correo sin verificar u origen de la web no permitido',
  })
  @ApiResponse({ status: 404, description: 'Alumno no matriculado' })
  @ApiResponse({ status: 503, description: 'Servicio no disponible' })
  async listStudentNotices(
    @Headers('authorization') authorization: string | undefined,
    @Headers('cookie') cookieHeader: string | undefined,
    @Headers('origin') origin: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<NoticeDto[]> {
    response.setHeader('Cache-Control', 'no-store')
    // En una lectura del mismo origen, el navegador no envía Origin.
    const bearer =
      authorization ??
      this.cookieBearer(
        cookieHeader,
        () => origin === undefined || isWebOrigin(origin),
      )
    const email = await this.authService.requireEmailOwnership(bearer)
    const notices = await this.attendance.listStudentNotices(email)
    if (!authorization) {
      response.setHeader(
        'X-Atempo-Student-Email',
        encodeURIComponent(email.trim().toLowerCase()),
      )
    }
    return notices
  }

  private assertExpectedEmail(
    expectedEmail: string | undefined,
    email: string,
  ): void {
    if (
      expectedEmail !== undefined &&
      expectedEmail.trim().toLowerCase() !== email.trim().toLowerCase()
    ) {
      throw conflict('WEB_SESSION_CHANGED', 'La sesión web ha cambiado.')
    }
  }

  private cookieBearer(
    cookieHeader: string | undefined,
    isAllowedOrigin: () => boolean,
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
    if (!isAllowedOrigin()) {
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
