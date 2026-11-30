import { ConflictError, NotFoundError } from '@atempo/errors'
import {
  PersonCourseRecord,
  PersonCourseRepository,
} from '../../person-course/person-course.repository'
import { POSTGRES_MOCK_PERSON_COURSES } from '../postgres-mock'

/** Matrículas de prueba. No guarda los cambios. */
export class MockPersonCourseRepository extends PersonCourseRepository {
  async retrieveAllPersonCourses(): Promise<PersonCourseRecord[]> {
    return POSTGRES_MOCK_PERSON_COURSES
  }

  async enrollPerson(
    enrollment: PersonCourseRecord,
  ): Promise<PersonCourseRecord> {
    if (isEnrolled(enrollment)) {
      throw new ConflictError('person_course ya existe', {
        id: 'person_course.taken',
      })
    }
    return enrollment
  }

  async unenrollPerson(enrollment: PersonCourseRecord): Promise<void> {
    if (!isEnrolled(enrollment)) {
      throw new NotFoundError('person_course no existe', {
        id: 'person_course.missing',
      })
    }
  }
}

function isEnrolled(enrollment: PersonCourseRecord): boolean {
  return POSTGRES_MOCK_PERSON_COURSES.some(
    (row) =>
      row.person_id === enrollment.person_id &&
      row.course_id === enrollment.course_id,
  )
}
