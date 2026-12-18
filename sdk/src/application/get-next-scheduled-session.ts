import { parseEmail } from '../domain/email'
import {
  findNextScheduledSession,
  type NextScheduledSession,
  type ScheduledSessionCandidate,
} from '../domain/next-scheduled-session'
import type { PersonRepository } from '../domain/person-repository'
import type { PlanningRepository } from '../domain/planning-repository'
import { isStudent } from '../domain/roles'
import type { DateOnly } from '../domain/scalars'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'

export type GetNextScheduledSessionInput = {
  readonly actorEmail: string
  readonly date: DateOnly
  readonly time: string
}

export type GetNextScheduledSessionDeps = {
  readonly persons: Pick<PersonRepository, 'findByEmail'>
  readonly planning: Pick<PlanningRepository, 'listCourses' | 'listSessions'>
}

export function createGetNextScheduledSession({
  persons,
  planning,
}: GetNextScheduledSessionDeps) {
  return async function getNextScheduledSession({
    actorEmail,
    date,
    time,
  }: GetNextScheduledSessionInput): Promise<
    Result<NextScheduledSession | null>
  > {
    const email = parseEmail(actorEmail)
    const person = email.ok ? await persons.findByEmail(email.value) : null
    if (
      !person ||
      person.invitationStatus !== 'active' ||
      !isStudent(person.roles)
    ) {
      return err(new AppError('FORBIDDEN', 'Se requiere un perfil de alumno.'))
    }

    const { organizationId } = person
    const courses = planning.listCourses(organizationId)
    const candidates: ScheduledSessionCandidate[] = []
    for (const course of courses) {
      if (
        course.organizationId !== organizationId ||
        !course.studentIds.includes(person.id)
      ) {
        continue
      }

      for (const session of planning.listSessions(course.id)) {
        if (
          session.courseId === course.id &&
          session.organizationId === organizationId
        ) {
          candidates.push({
            date: session.date,
            startsAt: session.startsAt,
            courseName: course.name,
            courseId: course.id,
            sessionId: session.id,
          })
        }
      }
    }

    const next = findNextScheduledSession({ date, time, candidates })
    if (!next) return ok(null)

    return ok({
      date: next.date,
      startsAt: next.startsAt,
      courseName: next.courseName,
    })
  }
}
