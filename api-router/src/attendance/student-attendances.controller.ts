import { Controller, Get, Headers, Res, UseGuards } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger'
import type { Response } from 'express'
import { AuthService } from '../auth/auth.service'
import { isWebOrigin } from '../auth/web-origin'
import { ContractException } from '../contract/contract-exception'
import { accessCookieName, readCookie } from '../shared/cookies'
import { StudentAttendanceDto } from './dto'
import { BearerGuard } from '../shared/bearer.guard'
import { DemoStudentAttendanceGuard } from './demo-attendance.guard'
import { AttendanceService } from './attendance.service'

@ApiTags('student attendances')
@ApiBearerAuth()
@UseGuards(BearerGuard, DemoStudentAttendanceGuard)
@Controller('students/me/attendances')
export class StudentAttendancesController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly authService: AuthService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Lista las marcas del alumno autenticado' })
  @ApiOkResponse({
    type: StudentAttendanceDto,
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
  @ApiResponse({ status: 403, description: 'Origen de la web no permitido' })
  @ApiResponse({ status: 404, description: 'Alumno no matriculado' })
  @ApiResponse({ status: 503, description: 'Servicio no disponible' })
  async listStudentAttendances(
    @Headers('authorization') authorization: string | undefined,
    @Headers('cookie') cookieHeader: string | undefined,
    @Headers('origin') origin: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StudentAttendanceDto[]> {
    response.setHeader('Cache-Control', 'no-store')
    const bearer = authorization ?? this.cookieBearer(cookieHeader, origin)
    const email = await this.authService.requireEmailOwnership(bearer)
    const attendances = await this.attendance.listStudentAttendances(email)
    if (!authorization) {
      response.setHeader(
        'X-Atempo-Student-Email',
        encodeURIComponent(email.trim().toLowerCase()),
      )
    }
    return attendances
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
    if (origin !== undefined && !isWebOrigin(origin)) {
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
