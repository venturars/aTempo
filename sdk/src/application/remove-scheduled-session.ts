import { parseUuid } from '../domain/scalars'
import { parseScheduledSessionCourse } from '../domain/scheduled-session'
import type { ScheduledSessionRepository } from '../domain/scheduled-session-repository'
import type { Result } from '../shared/result'

export function createRemoveScheduledSession(
  repository: ScheduledSessionRepository,
) {
  return async function removeScheduledSession(input: {
    organizationId: string
    courseId: string
    sessionId: string
  }): Promise<Result<void>> {
    const course = parseScheduledSessionCourse(input)
    if (!course.ok) return course
    const sessionId = parseUuid(input.sessionId)
    if (!sessionId.ok) return sessionId
    return repository.removeScheduledSession(course.value, sessionId.value)
  }
}
