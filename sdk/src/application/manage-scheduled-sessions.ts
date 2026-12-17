import { randomUUID } from 'node:crypto'
import type { PersonRepository } from '../domain/person-repository'
import {
  maxSessionOccurrences,
  scheduleKey,
  validateSchedule,
  type PlanningCourse,
  type ScheduledSession,
  type ScheduledSessionRecord,
  type SessionSchedule,
} from '../domain/planning'
import type { PlanningRepository } from '../domain/planning-repository'
import type { TeacherSessionRepository } from '../domain/teacher-session-repository'
import type { AttendanceTime } from '../domain/attendance-time'
import { asUuid, parseUuid } from '../domain/scalars'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'
import {
  createPlanningAccess,
  type PlanningCourseAccess,
} from './planning-access'

export type SessionFields = {
  date: string
  startsAt: string
  endsAt: string
  room: string
}
export type SessionBatchFields = Omit<SessionFields, 'date'> & {
  dates: string[]
}
export type SessionBatch = {
  sessions: ScheduledSession[]
  candidateCount: number
  skippedCount: number
}
type SessionAccess = PlanningCourseAccess & { sessionId: string }
type SessionDeps = {
  persons: PersonRepository
  planning: PlanningRepository
  attendance: TeacherSessionRepository
  time: AttendanceTime
}

function newSession(
  course: PlanningCourse,
  schedule: SessionSchedule,
): ScheduledSession {
  return {
    ...schedule,
    id: asUuid(randomUUID()),
    organizationId: course.organizationId,
    courseId: course.id,
    version: 1,
  }
}

function withVersion(session: ScheduledSessionRecord): ScheduledSession {
  return { ...session, version: session.version ?? 1 }
}

function duplicateSession(): Result<never> {
  return err(
    new AppError(
      'CONFLICT',
      'Ya existe una sesión con ese horario en el curso.',
    ),
  )
}

export function createScheduledSessions({
  persons,
  planning,
  attendance,
  time,
}: SessionDeps) {
  const { requireCourse } = createPlanningAccess(persons, planning)

  async function requireEditable(
    session: ScheduledSession,
  ): Promise<Result<void>> {
    if (session.attendanceFrozen) {
      if (!attendance.cancelOpening)
        return err(
          new AppError(
            'CONFLICT',
            'La sesión ya tiene una lista de asistencia.',
          ),
        )
      const cancelled = await attendance.cancelOpening(
        session.id,
        session.version,
      )
      if (!cancelled.ok) return cancelled
      return cancelled.value
        ? ok(undefined)
        : err(
            new AppError(
              'CONFLICT',
              'La sesión ya tiene una lista de asistencia.',
            ),
          )
    }
    const stored = await attendance.findById(session.id)
    if (!stored.ok) return stored
    return stored.value === null
      ? ok(undefined)
      : err(
          new AppError(
            'CONFLICT',
            'La sesión ya tiene una lista de asistencia.',
          ),
        )
  }

  async function requireSession(
    input: SessionAccess,
  ): Promise<Result<ScheduledSession>> {
    const course = await requireCourse(input)
    if (!course.ok) return course
    const sessionId = parseUuid(input.sessionId)
    if (!sessionId.ok) return sessionId
    const session = planning.findSession(sessionId.value)
    if (!session || session.courseId !== course.value.id) {
      return err(new AppError('NOT_FOUND', 'La sesión no existe.'))
    }
    return ok(withVersion(session))
  }

  return {
    async listScheduledSessions(
      input: PlanningCourseAccess,
    ): Promise<Result<ScheduledSession[]>> {
      const course = await requireCourse(input)
      return course.ok
        ? ok(planning.listSessions(course.value.id).map(withVersion))
        : course
    },
    async createScheduledSession(
      input: PlanningCourseAccess & SessionFields,
    ): Promise<Result<ScheduledSession>> {
      const course = await requireCourse(input)
      if (!course.ok) return course
      const schedule = validateSchedule(input)
      if (!schedule.ok) return schedule
      const interval = time.validateInterval(schedule.value)
      if (!interval.ok) return interval
      const key = scheduleKey(schedule.value)
      if (
        planning
          .listSessions(course.value.id)
          .some((session) => scheduleKey(session) === key)
      ) {
        return duplicateSession()
      }
      const session = newSession(course.value, schedule.value)
      planning.saveSessions([session])
      return ok(session)
    },
    async modifyScheduledSession(
      input: SessionAccess & SessionFields & { version: number },
    ): Promise<Result<ScheduledSession>> {
      const current = await requireSession(input)
      if (!current.ok) return current
      if (!Number.isSafeInteger(input.version) || input.version < 1) {
        return err(
          new AppError(
            'VALIDATION',
            'La versión de la sesión debe ser un entero positivo.',
          ),
        )
      }
      if (current.value.version !== input.version) {
        return err(
          new AppError(
            'CONFLICT',
            'La sesión cambió. Consulta la ficha actualizada.',
            undefined,
            'SCHEDULED_SESSION_VERSION_CONFLICT',
          ),
        )
      }
      const schedule = validateSchedule(input)
      if (!schedule.ok) return schedule
      const interval = time.validateInterval(schedule.value)
      if (!interval.ok) return interval
      const key = scheduleKey(schedule.value)
      if (
        planning
          .listSessions(current.value.courseId)
          .some(
            (session) =>
              session.id !== current.value.id && scheduleKey(session) === key,
          )
      ) {
        return duplicateSession()
      }
      const editable = await requireEditable(current.value)
      if (!editable.ok) return editable
      const next = {
        ...current.value,
        ...schedule.value,
        version: current.value.version + 1,
        attendanceFrozen: false,
      }
      planning.saveSessions([next])
      return ok(next)
    },
    async removeScheduledSession(input: SessionAccess): Promise<Result<void>> {
      const session = await requireSession(input)
      if (!session.ok) return session
      const editable = await requireEditable(session.value)
      if (!editable.ok) return editable
      planning.removeSession(session.value.id)
      return ok(undefined)
    },
    async createScheduledSessionBatch(
      input: PlanningCourseAccess & SessionBatchFields,
    ): Promise<Result<SessionBatch>> {
      const course = await requireCourse(input)
      if (!course.ok) return course
      const candidateCount = input.dates.length
      if (candidateCount < 1 || candidateCount > maxSessionOccurrences) {
        return err(
          new AppError(
            'VALIDATION',
            `La serie debe tener entre 1 y ${maxSessionOccurrences} sesiones candidatas.`,
          ),
        )
      }
      const seen = new Set(
        planning.listSessions(course.value.id).map(scheduleKey),
      )
      const sessions: ScheduledSession[] = []
      for (const date of input.dates) {
        const schedule = validateSchedule({ ...input, date })
        if (!schedule.ok) return schedule
        const interval = time.validateInterval(schedule.value)
        if (!interval.ok) return interval
        const key = scheduleKey(schedule.value)
        if (!seen.has(key)) {
          sessions.push(newSession(course.value, schedule.value))
          seen.add(key)
        }
      }
      planning.saveSessions(sessions)
      return ok({
        sessions,
        candidateCount,
        skippedCount: candidateCount - sessions.length,
      })
    },
  }
}
