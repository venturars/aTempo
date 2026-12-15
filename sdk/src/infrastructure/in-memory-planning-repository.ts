import {
  planningTeacherIds,
  type PlanningCourse,
  type PlanningCourseReceipt,
  type PlanningCourseReceiptScope,
  type ScheduledSession,
  type ScheduledSessionRecord,
} from '../domain/planning'
import type { PlanningRepository } from '../domain/planning-repository'
import type { Uuid } from '../domain/scalars'

export class InMemoryPlanningRepository implements PlanningRepository {
  private readonly courses: Map<Uuid, PlanningCourse>
  private readonly sessions: Map<Uuid, ScheduledSessionRecord>
  private readonly courseReceipts: Map<string, PlanningCourseReceipt>

  constructor(
    courses: PlanningCourse[] = [],
    sessions: ScheduledSessionRecord[] = [],
    courseReceipts: PlanningCourseReceipt[] = [],
  ) {
    this.courses = new Map(courses.map((course) => [course.id, course]))
    this.sessions = new Map(sessions.map((session) => [session.id, session]))
    this.courseReceipts = new Map(
      courseReceipts.map((receipt) => [receiptKey(receipt), receipt]),
    )
  }

  listCourses(organizationId: Uuid): PlanningCourse[] {
    return [...this.courses.values()].filter(
      (course) => course.organizationId === organizationId,
    )
  }

  findCourse(courseId: Uuid): PlanningCourse | undefined {
    return this.courses.get(courseId)
  }

  saveCourse(course: PlanningCourse): void {
    this.courses.set(course.id, course)
  }

  removeCourse(courseId: Uuid): void {
    this.courses.delete(courseId)
    for (const session of this.listSessions(courseId)) {
      this.removeSession(session.id)
    }
  }

  findCourseReceipt(
    scope: PlanningCourseReceiptScope,
  ): PlanningCourseReceipt | undefined {
    return this.courseReceipts.get(receiptKey(scope))
  }

  saveCourseReceipt(receipt: PlanningCourseReceipt): void {
    this.courseReceipts.set(receiptKey(receipt), receipt)
  }

  listSessions(courseId: Uuid): ScheduledSessionRecord[] {
    return [...this.sessions.values()].filter(
      (session) => session.courseId === courseId,
    )
  }

  findSession(sessionId: Uuid): ScheduledSessionRecord | undefined {
    return this.sessions.get(sessionId)
  }

  saveSessions(sessions: readonly ScheduledSession[]): void {
    for (const session of sessions) {
      this.sessions.set(session.id, session)
    }
  }

  removeSession(sessionId: Uuid): void {
    this.sessions.delete(sessionId)
  }

  countTeachingAssignments(personId: Uuid): number {
    return [...this.courses.values()].filter((course) =>
      planningTeacherIds(course).includes(personId),
    ).length
  }

  hasStudentAssignments({
    personId,
    organizationId,
  }: {
    personId: Uuid
    organizationId: Uuid
  }): boolean {
    return this.listCourses(organizationId).some((course) =>
      course.studentIds.includes(personId),
    )
  }

  removeStudent({
    personId,
    organizationId,
  }: {
    personId: Uuid
    organizationId: Uuid
  }): void {
    for (const course of this.listCourses(organizationId)) {
      if (course.studentIds.includes(personId)) {
        this.saveCourse({
          ...course,
          studentIds: course.studentIds.filter((id) => id !== personId),
          version: course.version + 1,
        })
      }
    }
  }

  snapshot(): {
    planningCourses: PlanningCourse[]
    sessions: ScheduledSessionRecord[]
    planningCourseReceipts: PlanningCourseReceipt[]
  } {
    return {
      planningCourses: [...this.courses.values()],
      sessions: [...this.sessions.values()],
      planningCourseReceipts: [...this.courseReceipts.values()],
    }
  }
}

function receiptKey({
  organizationId,
  actorId,
  key,
}: PlanningCourseReceiptScope): string {
  return `${organizationId}:${actorId}:${key}`
}
