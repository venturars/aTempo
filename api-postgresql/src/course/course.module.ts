import { Module } from '@nestjs/common'
import { DataAccessCourseRepository } from '../postgres/course/data-access-course.repository'
import { CourseController } from './course.controller'
import { CourseRepository } from './course.repository'
import { CourseService } from './course.service'

@Module({
  controllers: [CourseController],
  providers: [
    CourseService,
    { provide: CourseRepository, useClass: DataAccessCourseRepository },
  ],
})
export class CourseModule {}
