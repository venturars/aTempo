import * as dataAccess from '@atempo/data-access-postgres'
import {
  CourseChanges,
  CourseRecord,
  CourseRepository,
  NewCourse,
} from '../../course/course.repository'
import { readStoredData } from '../read-stored-data'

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
