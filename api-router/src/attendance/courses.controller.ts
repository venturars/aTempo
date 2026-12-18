import { Controller, Get, Param, Req, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger'
import type { Request } from 'express'
import { getVerifiedActorEmail } from '../auth/verified-actor'
import { BearerGuard } from '../shared/bearer.guard'
import { ScopedTeacherAttendanceGuard } from './demo-attendance.guard'
import { TeacherAttendanceGuard } from './teacher-attendance.guard'
import { AttendanceService } from './attendance.service'
import { CourseStudentDto } from './dto'

@ApiTags('courses')
@ApiBearerAuth()
@UseGuards(BearerGuard, ScopedTeacherAttendanceGuard, TeacherAttendanceGuard)
@Controller('courses')
export class CoursesController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get(':courseId/students')
  @ApiOkResponse({ type: CourseStudentDto, isArray: true })
  async listCourseStudents(
    @Param('courseId') courseId: string,
    @Req() request: Request,
  ): Promise<CourseStudentDto[]> {
    return this.attendance.listCourseStudents(
      courseId,
      getVerifiedActorEmail(request),
    )
  }
}
