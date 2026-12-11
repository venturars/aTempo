import {
  parseScheduledSessionCourse,
  type ScheduledSession,
} from '../domain/scheduled-session'
import type { ScheduledSessionRepository } from '../domain/scheduled-session-repository'
import type { Result } from '../shared/result'

export function createListScheduledSessions(
  repository: ScheduledSessionRepository,
) {
  return async function listScheduledSessions(input: {
    organizationId: string
    courseId: string
  }): Promise<Result<ScheduledSession[]>> {
    const course = parseScheduledSessionCourse(input)
    if (!course.ok) return course
    return repository.listScheduledSessions(course.value)
  }
}
