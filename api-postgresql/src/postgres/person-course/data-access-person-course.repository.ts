import * as dataAccess from '@atempo/data-access-postgres'
import {
  PersonCourseRecord,
  PersonCourseRepository,
} from '../../person-course/person-course.repository'
import { readStoredData } from '../read-stored-data'

/** Matrículas en PostgreSQL, a través de data-access/postgres. */
export class DataAccessPersonCourseRepository extends PersonCourseRepository {
  async retrieveAllPersonCourses(): Promise<PersonCourseRecord[]> {
    const { personCourses } = await readStoredData(() =>
      dataAccess.retrieveAllPersonCourses(),
    )
    return personCourses
  }

  async enrollPerson(
    enrollment: PersonCourseRecord,
  ): Promise<PersonCourseRecord> {
    const { personCourse } = await dataAccess.enrollPerson({
      personId: enrollment.person_id,
      courseId: enrollment.course_id,
    })
    return personCourse
  }

  async unenrollPerson(enrollment: PersonCourseRecord): Promise<void> {
    await dataAccess.unenrollPerson({
      personId: enrollment.person_id,
      courseId: enrollment.course_id,
    })
  }
}
