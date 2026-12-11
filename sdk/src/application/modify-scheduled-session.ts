import { parseUuid } from '../domain/scalars'
import {
  parseScheduledSessionCourse,
  parseScheduledSessionDetails,
  type ScheduledSession,
} from '../domain/scheduled-session'
import type { ScheduledSessionRepository } from '../domain/scheduled-session-repository'
import type { Result } from '../shared/result'
import type { CreateScheduledSessionInput } from './create-scheduled-session'

export function createModifyScheduledSession(
  repository: ScheduledSessionRepository,
) {
  return async function modifyScheduledSession(
    input: CreateScheduledSessionInput & { sessionId: string },
  ): Promise<Result<ScheduledSession>> {
    const course = parseScheduledSessionCourse(input)
    if (!course.ok) return course
    const sessionId = parseUuid(input.sessionId)
    if (!sessionId.ok) return sessionId
    const details = parseScheduledSessionDetails(input)
    if (!details.ok) return details
    return repository.modifyScheduledSession(
      course.value,
      sessionId.value,
      details.value,
    )
  }
}
