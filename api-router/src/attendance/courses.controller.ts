import { Controller, Get, Param, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { AuthService } from '../auth/auth.service'
import { directoryAuthorization } from '../auth/directory-authorization'
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger'
import { BearerGuard } from '../shared/bearer.guard'
import { ScopedTeacherAttendanceGuard } from './demo-attendance.guard'
import { AttendanceService } from './attendance.service'
import { CourseStudentDto } from './dto'

@ApiTags('courses')
@ApiBearerAuth()
@UseGuards(BearerGuard, ScopedTeacherAttendanceGuard)
@Controller('courses')
export class CoursesController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly auth: AuthService,
  ) {}

  @Get(':courseId/students')
  @ApiOkResponse({ type: CourseStudentDto, isArray: true })
  async listCourseStudents(
    @Param('courseId') courseId: string,
    @Req() request: Request,
  ): Promise<CourseStudentDto[]> {
    const email = await this.auth.getDirectoryEmail(
      directoryAuthorization(request),
    )
    return this.attendance.listCourseStudents(courseId, email)
  }
}
