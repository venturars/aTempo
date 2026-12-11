import type { Result } from '../shared/result'
import type {
  ScheduledSession,
  ScheduledSessionBatch,
  ScheduledSessionCourse,
  ScheduledSessionDetails,
} from './scheduled-session'
import type { Uuid } from './scalars'

export type ScheduledSessionRepository = {
  listScheduledSessions(
    course: ScheduledSessionCourse,
  ): Promise<Result<ScheduledSession[]>>
  createScheduledSession(
    session: ScheduledSession,
  ): Promise<Result<ScheduledSession>>
  createScheduledSessionBatch(
    course: ScheduledSessionCourse,
    candidates: readonly ScheduledSession[],
  ): Promise<Result<ScheduledSessionBatch>>
  modifyScheduledSession(
    course: ScheduledSessionCourse,
    sessionId: Uuid,
    details: ScheduledSessionDetails,
  ): Promise<Result<ScheduledSession>>
  removeScheduledSession(
    course: ScheduledSessionCourse,
    sessionId: Uuid,
  ): Promise<Result<void>>
}
