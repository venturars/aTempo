import type { PlanningCourse, ScheduledSession } from './planning'
import type { Uuid } from './scalars'

export type PlanningRepository = {
  listCourses(organizationId: Uuid): PlanningCourse[]
  findCourse(courseId: Uuid): PlanningCourse | undefined
  saveCourse(course: PlanningCourse): void
  removeCourse(courseId: Uuid): void
  listSessions(courseId: Uuid): ScheduledSession[]
  findSession(sessionId: Uuid): ScheduledSession | undefined
  saveSessions(sessions: readonly ScheduledSession[]): void
  removeSession(sessionId: Uuid): void
  countTeachingAssignments(personId: Uuid): number
  removeStudent(personId: Uuid): void
}
