import { Module } from '@nestjs/common'
import { DataAccessCourseRepository } from '../postgres/course/data-access-course.repository'
import { MockCourseRepository } from '../postgres/course/mock-course.repository'
import { usesMock } from '../postgres/uses-mock'
import { CourseController } from './course.controller'
import { CourseRepository } from './course.repository'
import { CourseService } from './course.service'

function createCourseRepository(): CourseRepository {
  return usesMock()
    ? new MockCourseRepository()
    : new DataAccessCourseRepository()
}

@Module({
  controllers: [CourseController],
  providers: [
    CourseService,
    { provide: CourseRepository, useFactory: createCourseRepository },
  ],
})
export class CourseModule {}
