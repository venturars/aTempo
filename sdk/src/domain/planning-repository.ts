import type {
  PlanningCourse,
  PlanningCourseReceipt,
  PlanningCourseReceiptScope,
  ScheduledSession,
  ScheduledSessionRecord,
} from './planning'
import type { Uuid } from './scalars'

export type PlanningRepository = {
  listCourses(organizationId: Uuid): PlanningCourse[]
  findCourse(courseId: Uuid): PlanningCourse | undefined
  saveCourse(course: PlanningCourse): void
  removeCourse(courseId: Uuid): void
  findCourseReceipt(
    scope: PlanningCourseReceiptScope,
  ): PlanningCourseReceipt | undefined
  saveCourseReceipt(receipt: PlanningCourseReceipt): void
  listSessions(courseId: Uuid): ScheduledSessionRecord[]
  findSession(sessionId: Uuid): ScheduledSessionRecord | undefined
  saveSessions(sessions: readonly ScheduledSession[]): void
  removeSession(sessionId: Uuid): void
  countTeachingAssignments(personId: Uuid): number
  hasStudentAssignments(student: {
    personId: Uuid
    organizationId: Uuid
  }): boolean
  removeStudent(student: { personId: Uuid; organizationId: Uuid }): void
}
