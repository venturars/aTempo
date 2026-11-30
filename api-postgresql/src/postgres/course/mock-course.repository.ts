import { randomUUID } from 'node:crypto'
import { ConflictError, NotFoundError } from '@atempo/errors'
import {
  CourseChanges,
  CourseRecord,
  CourseRepository,
  NewCourse,
} from '../../course/course.repository'
import {
  POSTGRES_MOCK_COURSES,
  POSTGRES_MOCK_ORGANIZATIONS,
} from '../postgres-mock'

/** Cursos de prueba. No guarda los cambios. */
export class MockCourseRepository extends CourseRepository {
  async retrieveAllCourses(): Promise<CourseRecord[]> {
    return POSTGRES_MOCK_COURSES
  }

  async retrieveCourseById(id: string): Promise<CourseRecord | null> {
    return POSTGRES_MOCK_COURSES.find((course) => course.id === id) ?? null
  }

  async addCourse(newCourse: NewCourse): Promise<CourseRecord> {
    ensureOrganizationExists(newCourse.organization_id)
    const course = { id: randomUUID(), ...newCourse }
    ensureNotTaken(course)
    return course
  }

  async modifyCourse(
    id: string,
    changes: CourseChanges,
  ): Promise<CourseRecord> {
    const course = { ...(await this.requireCourse(id)), ...changes }
    ensureNotTaken(course)
    return course
  }

  async removeCourse(id: string): Promise<void> {
    await this.requireCourse(id)
  }

  private async requireCourse(id: string): Promise<CourseRecord> {
    const course = await this.retrieveCourseById(id)
    if (course === null) {
      throw new NotFoundError('course no existe', { id: 'course.missing' })
    }
    return course
  }
}

function ensureOrganizationExists(organizationId: string): void {
  const exists = POSTGRES_MOCK_ORGANIZATIONS.some(
    (organization) => organization.id === organizationId,
  )
  if (!exists) {
    throw new NotFoundError('organization no existe', {
      id: 'organization.missing',
    })
  }
}

function ensureNotTaken(course: CourseRecord): void {
  const taken = POSTGRES_MOCK_COURSES.some(
    (other) =>
      other.id !== course.id &&
      ((other.organization_id === course.organization_id &&
        other.acronym === course.acronym) ||
        other.contract_address.toLowerCase() ===
          course.contract_address.toLowerCase()),
  )
  if (taken) {
    throw new ConflictError('course ya existe', { id: 'course.taken' })
  }
}
