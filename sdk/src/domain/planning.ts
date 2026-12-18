import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'
import { parseDateOnly, type DateOnly, type Uuid } from './scalars'
import { parseNonEmptyText, type NonEmptyText } from './text'

export type PlanningCourse = {
  readonly id: Uuid
  readonly organizationId: Uuid
  readonly name: NonEmptyText
  readonly teacherId: Uuid
  readonly teacherIds?: readonly Uuid[]
  readonly studentIds: readonly Uuid[]
  readonly version: number
}

export function planningTeacherIds(
  course: Pick<PlanningCourse, 'teacherId' | 'teacherIds'>,
): readonly Uuid[] {
  return course.teacherIds ?? [course.teacherId]
}

export type PlanningCourseReceiptScope = {
  readonly organizationId: Uuid
  readonly actorId: Uuid
  readonly key: Uuid
}

export type PlanningCourseReceipt = PlanningCourseReceiptScope & {
  readonly fingerprint: string
  readonly courseId: Uuid
}

export type SessionSchedule = {
  readonly date: DateOnly
  readonly startsAt: string
  readonly endsAt: string
  readonly room: NonEmptyText
}

export type ScheduledSession = SessionSchedule & {
  readonly id: Uuid
  readonly organizationId: Uuid
  readonly courseId: Uuid
  readonly version: number
  readonly attendanceFrozen?: boolean
}

export type ScheduledSessionRecord = Omit<ScheduledSession, 'version'> & {
  readonly version?: number
}

export const maxSessionOccurrences = 366

const localTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export function validateSchedule(input: {
  date: string
  startsAt: string
  endsAt: string
  room: string
}): Result<SessionSchedule> {
  const date = parseDateOnly(input.date)
  if (!date.ok) return date
  const room = parseNonEmptyText(input.room, 'El aula')
  if (!room.ok) return room
  const { startsAt, endsAt } = input
  if (
    !localTime.test(startsAt) ||
    !localTime.test(endsAt) ||
    startsAt >= endsAt
  ) {
    return err(
      new AppError(
        'VALIDATION',
        'El fin debe ser posterior al inicio en el mismo día.',
      ),
    )
  }
  return ok({ date: date.value, startsAt, endsAt, room: room.value })
}

export function scheduleKey({
  date,
  startsAt,
  endsAt,
}: SessionSchedule): string {
  return `${date} ${startsAt} ${endsAt}`
}
