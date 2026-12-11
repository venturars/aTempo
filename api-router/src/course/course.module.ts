import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { CourseService } from './course.service'
import { OrganizationCoursePeopleController } from './organization-course-people.controller'
import { OrganizationCourseStudentsController } from './organization-course-students.controller'
import { OrganizationCoursesController } from './organization-courses.controller'

import { ScheduledSessionService } from './scheduled-session.service'
import { ScheduledSessionsController } from './scheduled-sessions.controller'

@Module({
  imports: [AuthModule],
  controllers: [
    OrganizationCoursesController,
    OrganizationCoursePeopleController,
    OrganizationCourseStudentsController,
    ScheduledSessionsController,
  ],
  providers: [CourseService, ScheduledSessionService],
})
export class CourseModule {}
