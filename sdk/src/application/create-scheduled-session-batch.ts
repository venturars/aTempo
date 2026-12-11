import { randomUUID } from 'node:crypto'
import { asUuid } from '../domain/scalars'
import {
  parseScheduledSessionBatch,
  parseScheduledSessionCourse,
  type ScheduledSessionBatch,
} from '../domain/scheduled-session'
import type { ScheduledSessionRepository } from '../domain/scheduled-session-repository'
import type { Result } from '../shared/result'

export function createCreateScheduledSessionBatch(
  repository: ScheduledSessionRepository,
) {
  return async function createScheduledSessionBatch(input: {
    organizationId: string
    courseId: string
    dates: readonly string[]
    startTime: string
    endTime: string
    room: string
  }): Promise<Result<ScheduledSessionBatch>> {
    const course = parseScheduledSessionCourse(input)
    if (!course.ok) return course
    const details = parseScheduledSessionBatch(input)
    if (!details.ok) return details
    const candidates = details.value.map((session) => ({
      id: asUuid(randomUUID()),
      ...course.value,
      ...session,
    }))
    return repository.createScheduledSessionBatch(course.value, candidates)
  }
}
