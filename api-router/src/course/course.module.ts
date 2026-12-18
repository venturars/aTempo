import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { CourseService } from './course.service'
import { OrganizationCourseSessionsController } from './organization-course-sessions.controller'
import { PlanningService } from './planning.service'
import { OrganizationCoursePeopleController } from './organization-course-people.controller'
import { OrganizationCourseStudentsController } from './organization-course-students.controller'
import { OrganizationCoursesController } from './organization-courses.controller'
import { StudentScheduledSessionController } from './student-scheduled-session.controller'

@Module({
  imports: [AuthModule],
  controllers: [
    OrganizationCoursesController,
    OrganizationCourseSessionsController,
    OrganizationCoursePeopleController,
    OrganizationCourseStudentsController,
    StudentScheduledSessionController,
  ],
  providers: [CourseService, PlanningService],
})
export class CourseModule {}
