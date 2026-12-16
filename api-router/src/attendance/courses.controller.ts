import { UseGuards } from '@nestjs/common'
import { Controller, Get, Param } from '@nestjs/common'
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger'
import { BearerGuard } from '../shared/bearer.guard'
import { DemoAttendanceGuard } from './demo-attendance.guard'
import { AttendanceService } from './attendance.service'
import { CourseStudentDto } from './dto'

@ApiTags('courses')
@ApiBearerAuth()
@UseGuards(BearerGuard, DemoAttendanceGuard)
@Controller('courses')
export class CoursesController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get(':courseId/students')
  @ApiOkResponse({ type: CourseStudentDto, isArray: true })
  listCourseStudents(
    @Param('courseId') courseId: string,
  ): Promise<CourseStudentDto[]> {
    return this.attendance.listCourseStudents(courseId)
  }
}
