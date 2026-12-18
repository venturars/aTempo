import { Injectable } from '@nestjs/common'
import {
  PersonCourseRecord,
  PersonCourseRepository,
} from './person-course.repository'

@Injectable()
export class PersonCourseService {
  constructor(private readonly personCourses: PersonCourseRepository) {}

  retrieveAllPersonCourses(): Promise<PersonCourseRecord[]> {
    return this.personCourses.retrieveAllPersonCourses()
  }

  enrollPerson(enrollment: PersonCourseRecord): Promise<PersonCourseRecord> {
    return this.personCourses.enrollPerson(enrollment)
  }

  unenrollPerson(enrollment: PersonCourseRecord): Promise<void> {
    return this.personCourses.unenrollPerson(enrollment)
  }
}
