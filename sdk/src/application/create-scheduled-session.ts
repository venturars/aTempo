import { randomUUID } from 'node:crypto'
import { asUuid } from '../domain/scalars'
import {
  parseScheduledSessionCourse,
  parseScheduledSessionDetails,
  type ScheduledSession,
} from '../domain/scheduled-session'
import type { ScheduledSessionRepository } from '../domain/scheduled-session-repository'
import type { Result } from '../shared/result'

export type CreateScheduledSessionInput = {
  organizationId: string
  courseId: string
  date: string
  startTime: string
  endTime: string
  room: string
}

export function createCreateScheduledSession(
  repository: ScheduledSessionRepository,
) {
  return async function createScheduledSession(
    input: CreateScheduledSessionInput,
  ): Promise<Result<ScheduledSession>> {
    const course = parseScheduledSessionCourse(input)
    if (!course.ok) return course
    const details = parseScheduledSessionDetails(input)
    if (!details.ok) return details
    return repository.createScheduledSession({
      id: asUuid(randomUUID()),
      ...course.value,
      ...details.value,
    })
  }
}
