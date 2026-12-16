import { Controller, Get, Headers, Param, Res, UseGuards } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger'
import type { Response } from 'express'
import { AuthService } from '../auth/auth.service'
import { NoticeDto } from './dto'
import { BearerGuard } from '../shared/bearer.guard'
import { DemoAttendanceGuard } from './demo-attendance.guard'
import { AttendanceService } from './attendance.service'

// Solo Bearer: la cookie de la web no sirve para leer los avisos de toda la clase.
@ApiTags('class notices (mock)')
@ApiBearerAuth()
@UseGuards(BearerGuard, DemoAttendanceGuard)
@Controller('courses/:courseId/notices')
export class CourseNoticesController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly authService: AuthService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Lista los avisos de la clase para su profesor' })
  @ApiOkResponse({ type: NoticeDto, isArray: true })
  @ApiResponse({ status: 401, description: 'Sesión ausente o no válida' })
  @ApiResponse({
    status: 403,
    description: 'Correo sin verificar o distinto del profesor de la clase',
  })
  @ApiResponse({ status: 404, description: 'El curso no existe' })
  @ApiResponse({ status: 503, description: 'Servicio no disponible' })
  async listCourseNotices(
    @Param('courseId') courseId: string,
    @Headers('authorization') authorization: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<NoticeDto[]> {
    response.setHeader('Cache-Control', 'no-store')
    const email = await this.authService.requireEmailOwnership(authorization)
    return this.attendance.listCourseNotices(email, courseId)
  }
}
