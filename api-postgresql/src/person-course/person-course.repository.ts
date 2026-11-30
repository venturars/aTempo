export type PersonCourseRecord = {
  person_id: string
  course_id: string
}

/**
 * Contrato de acceso a las matrículas. Lo implementan las clases de
 * src/postgres/person-course/. Los fallos se lanzan como errores de
 * @atempo/errors.
 */
export abstract class PersonCourseRepository {
  abstract retrieveAllPersonCourses(): Promise<PersonCourseRecord[]>
  abstract enrollPerson(
    enrollment: PersonCourseRecord,
  ): Promise<PersonCourseRecord>
  abstract unenrollPerson(enrollment: PersonCourseRecord): Promise<void>
}
