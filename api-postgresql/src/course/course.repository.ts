export type CourseRecord = {
  id: string
  organization_id: string
  name: string
  acronym: string
  start_at: string
  end_at: string
  contract_address: string
}

export type NewCourse = Omit<CourseRecord, 'id'>

/** Campos que cambia un PATCH. Lo que no viene se queda como está. */
export type CourseChanges = Partial<Omit<NewCourse, 'organization_id'>>

/**
 * Contrato de acceso a los cursos. Lo implementan las clases de
 * src/postgres/course/. Los fallos se lanzan como errores de @atempo/errors.
 */
export abstract class CourseRepository {
  abstract retrieveAllCourses(): Promise<CourseRecord[]>
  abstract retrieveCourseById(id: string): Promise<CourseRecord | null>
  abstract addCourse(course: NewCourse): Promise<CourseRecord>
  abstract modifyCourse(
    id: string,
    changes: CourseChanges,
  ): Promise<CourseRecord>
  abstract removeCourse(id: string): Promise<void>
}
