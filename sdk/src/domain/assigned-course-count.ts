import type { CourseRepository } from './course-repository'
import type { EnrollmentRepository } from './enrollment-repository'
import type { Uuid } from './scalars'

export type AssignedCourseCount = {
  countAssignedCourses(input: { personId: Uuid }): Promise<number>
}

export function zeroAssignedCourseCount(): AssignedCourseCount {
  return {
    async countAssignedCourses() {
      return 0
    },
  }
}

export function fixedAssignedCourseCount(count: number): AssignedCourseCount {
  return {
    async countAssignedCourses() {
      return count
    },
  }
}

export function createEnrollmentAssignedCourseCount(
  store: EnrollmentRepository & CourseRepository,
): AssignedCourseCount {
  return {
    async countAssignedCourses({ personId }) {
      const courseIds = await store.listCourseIdsByPerson(personId)
      let count = 0
      for (const courseId of courseIds) {
        if (await store.findById(courseId)) count++
      }
      return count
    },
  }
}
