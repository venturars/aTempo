import { Module } from '@nestjs/common'
import { DataAccessPersonCourseRepository } from '../postgres/person-course/data-access-person-course.repository'
import { MockPersonCourseRepository } from '../postgres/person-course/mock-person-course.repository'
import { usesMock } from '../postgres/uses-mock'
import { PersonCourseController } from './person-course.controller'
import { PersonCourseRepository } from './person-course.repository'
import { PersonCourseService } from './person-course.service'

function createPersonCourseRepository(): PersonCourseRepository {
  return usesMock()
    ? new MockPersonCourseRepository()
    : new DataAccessPersonCourseRepository()
}

@Module({
  controllers: [PersonCourseController],
  providers: [
    PersonCourseService,
    {
      provide: PersonCourseRepository,
      useFactory: createPersonCourseRepository,
    },
  ],
})
export class PersonCourseModule {}
