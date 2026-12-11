import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'
import { parseDateOnly, parseUuid, type DateOnly, type Uuid } from './scalars'
import { parseNonEmptyText, type NonEmptyText } from './text'

export const maxScheduledSessionDates = 366
const clockTimePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export type ScheduledSessionCourse = {
  readonly organizationId: Uuid
  readonly courseId: Uuid
}

export function parseScheduledSessionCourse(input: {
  readonly organizationId: string
  readonly courseId: string
}): Result<ScheduledSessionCourse> {
  const organizationId = parseUuid(input.organizationId)
  if (!organizationId.ok) return organizationId
  const courseId = parseUuid(input.courseId)
  if (!courseId.ok) return courseId
  return ok({ organizationId: organizationId.value, courseId: courseId.value })
}

export type ScheduledSessionDetails = {
  readonly date: DateOnly
  readonly startTime: string
  readonly endTime: string
  readonly room: NonEmptyText
}

export type ScheduledSession = ScheduledSessionDetails & {
  readonly id: Uuid
  readonly courseId: Uuid
  readonly organizationId: Uuid
}

export type ScheduledSessionBatch = {
  readonly sessions: ScheduledSession[]
  readonly candidateCount: number
  readonly skippedCount: number
}

type SessionInput = {
  readonly startTime: string
  readonly endTime: string
  readonly room: string
}

export function parseScheduledSessionDetails(
  input: SessionInput & { date: string },
): Result<ScheduledSessionDetails> {
  const date = parseDateOnly(input.date)
  if (!date.ok) return date
  if (date.value.startsWith('0000-')) {
    return err(
      new AppError('VALIDATION', 'La fecha no existe en el calendario.'),
    )
  }

  if (
    !clockTimePattern.test(input.startTime) ||
    !clockTimePattern.test(input.endTime)
  ) {
    return err(
      new AppError('VALIDATION', 'Las horas deben tener el formato HH:mm.'),
    )
  }
  if (input.endTime <= input.startTime) {
    return err(
      new AppError(
        'VALIDATION',
        'La hora de fin debe ser posterior al inicio.',
      ),
    )
  }

  const room = parseNonEmptyText(input.room, 'El aula')
  if (!room.ok) return room

  return ok({
    date: date.value,
    startTime: input.startTime,
    endTime: input.endTime,
    room: room.value,
  })
}

export function parseScheduledSessionBatch(
  input: SessionInput & { dates: readonly string[] },
): Result<ScheduledSessionDetails[]> {
  if (input.dates.length < 1 || input.dates.length > maxScheduledSessionDates) {
    return err(
      new AppError('VALIDATION', 'El lote debe contener de 1 a 366 fechas.'),
    )
  }

  const dates = new Set<DateOnly>()
  const batch: ScheduledSessionDetails[] = []
  for (const date of input.dates) {
    const session = parseScheduledSessionDetails({ ...input, date })
    if (!session.ok) return session
    if (dates.has(session.value.date)) {
      return err(
        new AppError('VALIDATION', 'El lote contiene fechas repetidas.'),
      )
    }
    dates.add(session.value.date)
    batch.push(session.value)
  }

  return ok(batch)
}

export function scheduledSessionSlot(session: ScheduledSessionDetails): string {
  return `${session.date}\t${session.startTime}\t${session.endTime}`
}
