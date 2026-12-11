import type { PlanningCourse, ScheduledSession } from '../domain/planning'
import type { PlanningRepository } from '../domain/planning-repository'
import type { Uuid } from '../domain/scalars'

export class InMemoryPlanningRepository implements PlanningRepository {
  private readonly courses: Map<Uuid, PlanningCourse>
  private readonly sessions: Map<Uuid, ScheduledSession>

  constructor(
    courses: PlanningCourse[] = [],
    sessions: ScheduledSession[] = [],
  ) {
    this.courses = new Map(courses.map((course) => [course.id, course]))
    this.sessions = new Map(sessions.map((session) => [session.id, session]))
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

  listSessions(courseId: Uuid): ScheduledSession[] {
    return [...this.sessions.values()].filter(
      (session) => session.courseId === courseId,
    )
  }

  findSession(sessionId: Uuid): ScheduledSession | undefined {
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
    return [...this.courses.values()].filter(
      (course) => course.teacherId === personId,
    ).length
  }

  removeStudent(personId: Uuid): void {
    for (const course of this.courses.values()) {
      if (course.studentIds.includes(personId)) {
        this.saveCourse({
          ...course,
          studentIds: course.studentIds.filter((id) => id !== personId),
        })
      }
    }
  }

  snapshot(): {
    planningCourses: PlanningCourse[]
    sessions: ScheduledSession[]
  } {
    return {
      planningCourses: [...this.courses.values()],
      sessions: [...this.sessions.values()],
    }
  }
}
