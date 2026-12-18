import { Module } from '@nestjs/common'
import { DataAccessPersonCourseRepository } from '../postgres/person-course/data-access-person-course.repository'
import { PersonCourseController } from './person-course.controller'
import { PersonCourseRepository } from './person-course.repository'
import { PersonCourseService } from './person-course.service'

@Module({
  controllers: [PersonCourseController],
  providers: [
    PersonCourseService,
    {
      provide: PersonCourseRepository,
      useClass: DataAccessPersonCourseRepository,
    },
  ],
})
export class PersonCourseModule {}
