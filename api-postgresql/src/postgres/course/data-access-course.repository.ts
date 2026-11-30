import * as dataAccess from '@atempo/data-access-postgres'
import { PersistenceError, ValidationError } from '@atempo/errors'
import {
  CourseChanges,
  CourseRecord,
  CourseRepository,
  NewCourse,
} from '../../course/course.repository'

/** Cursos en PostgreSQL, a través de data-access/postgres. */
export class DataAccessCourseRepository extends CourseRepository {
  async retrieveAllCourses(): Promise<CourseRecord[]> {
    const { courses } = await readStoredData(() =>
      dataAccess.retrieveAllCourses(),
    )
    return courses
  }

  async retrieveCourseById(id: string): Promise<CourseRecord | null> {
    const { course } = await readStoredData(() =>
      dataAccess.retrieveCourseById({ id }),
    )
    return course
  }

  async addCourse(newCourse: NewCourse): Promise<CourseRecord> {
    const { course } = await dataAccess.addCourse({ course: newCourse })
    return course
  }

  async modifyCourse(
    id: string,
    changes: CourseChanges,
  ): Promise<CourseRecord> {
    const { course } = await dataAccess.modifyCourse({ id, changes })
    return course
  }

  async removeCourse(id: string): Promise<void> {
    await dataAccess.removeCourse({ id })
  }
}

// En una lectura la petición ya era correcta: si el paquete rechaza una fila
// guardada, el fallo es de los datos (503) y no de quien pregunta (400).
async function readStoredData<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read()
  } catch (error) {
    if (error instanceof ValidationError) {
      throw new PersistenceError(error.message, {
        id: error.id,
        entity: error.entity,
        field: error.field,
        cause: error,
      })
    }
    throw error
  }
}
