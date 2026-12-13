import type { DateOnly, Uuid } from './scalars'

export type NextScheduledSession = {
  readonly date: DateOnly
  readonly startsAt: string
  readonly courseName: string
}

export type ScheduledSessionCandidate = NextScheduledSession & {
  readonly courseId: Uuid
  readonly sessionId: Uuid
}

export function findNextScheduledSession(input: {
  readonly date: DateOnly
  readonly time: string
  readonly candidates: readonly ScheduledSessionCandidate[]
}): ScheduledSessionCandidate | null {
  const cutoff = `${input.date} ${input.time}`
  let next: ScheduledSessionCandidate | null = null
  let nextKey = ''

  for (const candidate of input.candidates) {
    const start = `${candidate.date} ${candidate.startsAt}`
    if (start <= cutoff) continue

    const key = `${start} ${candidate.courseId} ${candidate.sessionId}`
    if (!next || key < nextKey) {
      next = candidate
      nextKey = key
    }
  }

  return next
}
