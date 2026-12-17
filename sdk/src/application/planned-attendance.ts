import type { AttendanceCorrection } from '../domain/attendance-correction'
import { attendanceError } from '../domain/attendance-errors'
import type { AttendanceTime } from '../domain/attendance-time'
import { codePeriodMilliseconds, codePeriodOf } from '../domain/check-in-code'
import type { ClassSession } from '../domain/class-session'
import type { PlanningCourse, ScheduledSessionRecord } from '../domain/planning'
import { parseDateOnly, parseUuid } from '../domain/scalars'
import type { TeacherSessionRepository } from '../domain/teacher-session-repository'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'
import { toClassStudent, type GetAttendanceScope } from './attendance-directory'
import { createTeacherSessions } from './teacher-sessions'

type AssignedSession = {
  session: ScheduledSessionRecord
  course: PlanningCourse
}

type ActorInput = { actorEmail: string }
type TeacherSessionInput = ActorInput & { sessionId: string }
type CodeForSession = (sessionId: string, period: number) => string

export function createPlannedAttendance({
  getAttendanceScope,
  freezeScheduledSession,
  repository,
  time,
  now,
  codeForSession,
}: {
  getAttendanceScope: GetAttendanceScope
  freezeScheduledSession: (input: {
    actorEmail: string
    sessionId: string
    today: string
  }) => Promise<Result<number>>
  repository: TeacherSessionRepository
  time: AttendanceTime
  now: () => number
  codeForSession: CodeForSession
}) {
  const attendance = createTeacherSessions(repository, {
    persistScheduled: false,
  })

  function scheduled({ session, course }: AssignedSession): ClassSession {
    return {
      id: session.id,
      courseId: course.id,
      courseName: course.name,
      startsAt: time.toDateTime(session.date, session.startsAt),
      endsAt: time.toDateTime(session.date, session.endsAt),
      room: session.room,
      state: 'scheduled',
      lateMinutes: 10,
    }
  }

  async function requireTeacherSession(input: TeacherSessionInput) {
    const id = parseUuid(input.sessionId)
    if (!id.ok) return id
    const scope = await getAttendanceScope({
      actorEmail: input.actorEmail,
      role: 'teacher',
    })
    if (!scope.ok) return scope
    const target = scope.value.sessions.find(
      ({ session }) => session.id === id.value,
    )
    if (!target) {
      return err<never>(
        new AppError(
          'NOT_FOUND',
          'La sesión no existe.',
          undefined,
          'SESSION_NOT_FOUND',
        ),
      )
    }
    return ok({
      sessionId: target.session.id,
      dailySession: scheduled(target),
      teacherId: scope.value.actor.id,
      listStudents: () => scope.value.listCourseStudents(target.course),
    })
  }

  return {
    async listSessions(input: ActorInput & { date?: string }) {
      const date =
        input.date === undefined ? ok(undefined) : parseDateOnly(input.date)
      if (!date.ok) return date
      const scope = await getAttendanceScope({
        actorEmail: input.actorEmail,
        role: 'teacher',
      })
      if (!scope.ok) return scope
      const sessions = scope.value.sessions
        .filter(
          ({ session }) =>
            date.value === undefined || session.date === date.value,
        )
        .map(scheduled)
        .sort(compareSessions)
      if (sessions.length === 0) return ok(sessions)
      const states = await repository.listSessionStates()
      if (!states.ok) return states
      const byId = new Map(
        states.value.map(({ sessionId, state }) => [sessionId, state]),
      )
      return ok(
        sessions.map((session) => ({
          ...session,
          state: byId.get(session.id) ?? session.state,
        })),
      )
    },

    async getSession(input: TeacherSessionInput) {
      const session = await requireTeacherSession(input)
      return session.ok ? attendance.getSession(session.value) : session
    },

    async listAttendances(input: TeacherSessionInput) {
      const session = await requireTeacherSession(input)
      if (!session.ok) return session
      return attendance.listAttendances({
        ...session.value,
        students: await session.value.listStudents(),
      })
    },

    async listCourseStudents(input: ActorInput & { courseId: string }) {
      const id = parseUuid(input.courseId)
      if (!id.ok) return id
      const scope = await getAttendanceScope({
        actorEmail: input.actorEmail,
        role: 'teacher',
      })
      if (!scope.ok) return scope
      const course = scope.value.courses.find(
        (candidate) => candidate.id === id.value,
      )
      if (!course)
        return err<never>(
          new AppError(
            'NOT_FOUND',
            'El curso no existe.',
            undefined,
            'COURSE_NOT_FOUND',
          ),
        )
      const students = await scope.value.listCourseStudents(course)
      return ok(students.map(({ studentId, name }) => ({ studentId, name })))
    },

    async openSession(input: TeacherSessionInput) {
      const instant = now()
      const frozen = await freezeScheduledSession({
        ...input,
        today: time.civilTime(instant).date,
      })
      if (!frozen.ok) return frozen
      const session = await requireTeacherSession(input)
      if (!session.ok) return session
      return attendance.openSession({
        ...session.value,
        generation: frozen.value,
        students: await session.value.listStudents(),
        today: time.civilTime(instant).date,
        now: instant,
      })
    },

    async closeSession(input: TeacherSessionInput) {
      const session = await requireTeacherSession(input)
      if (!session.ok) return session
      return attendance.closeSession({
        ...session.value,
        students: await session.value.listStudents(),
        closedAt: new Date(now()).toISOString(),
        currentTime: now,
      })
    },

    async checkInCode(input: TeacherSessionInput) {
      const session = await requireTeacherSession(input)
      return session.ok
        ? attendance.checkInCode({
            ...session.value,
            now: now(),
            currentTime: now,
            codeForSession,
          })
        : session
    },

    async correctAttendance(
      input: TeacherSessionInput & {
        studentId: string
        correction: AttendanceCorrection
      },
    ) {
      const id = parseUuid(input.studentId)
      if (!id.ok) return id
      const session = await requireTeacherSession(input)
      if (!session.ok) return session
      return attendance.correctAttendance({
        ...session.value,
        studentId: id.value,
        correction: input.correction,
        students: await session.value.listStudents(),
        correctedBy: session.value.teacherId,
        correctedAt: new Date(now()).toISOString(),
      })
    },

    async checkIn(
      input: ActorInput & {
        code: string
        attemptId?: string
        sessionId?: string
        method?: 'manual' | 'qr'
      },
    ) {
      const scope = await getAttendanceScope({
        actorEmail: input.actorEmail,
        role: 'student',
      })
      if (!scope.ok) return scope
      const eligible = new Map(
        scope.value.sessions.map((session) => [session.session.id, session]),
      )
      if (eligible.size === 0)
        return err<never>(attendanceError('CHECK_IN_CODE_INVALID'))
      let instant = now()
      if (input.sessionId === undefined)
        return err<never>(attendanceError('CHECK_IN_CODE_INVALID'))
      const id = parseUuid(input.sessionId)
      if (!id.ok) return id
      const sessionId = id.value
      const actor = scope.value.actor
      const target = eligible.get(sessionId)
      if (!target) return err<never>(attendanceError('CHECK_IN_CODE_INVALID'))
      async function validateStates() {
        instant = now()
        const states = await repository.listSessionStates()
        if (!states.ok) return states
        const period = codePeriodOf(instant)
        const matches = states.value.filter(
          ({ sessionId, state, openedAt, closedAt }) =>
            parseUuid(sessionId).ok &&
            openedAt !== null &&
            openedAt < (period + 1) * codePeriodMilliseconds &&
            (state === 'open' ||
              (state === 'closed' &&
                (closedAt == null ||
                  closedAt >= period * codePeriodMilliseconds))) &&
            codeForSession(sessionId, period) === input.code,
        )
        if (matches.length > 1) {
          if (input.attemptId !== undefined) {
            const receipt = await repository.findCheckInReceipt({
              attemptId: input.attemptId,
              studentId: actor.id,
              sessionId,
            })
            if (!receipt.ok) return receipt
            if (receipt.value !== null) return ok(states.value)
          }
          return err<never>(attendanceError('CHECK_IN_CODE_INVALID'))
        }
        return ok(states.value)
      }
      return attendance.checkIn({
        email: actor.email,
        students: [toClassStudent(actor)],
        session: scheduled(target),
        authorizeSession: async (current) => {
          const fresh = await getAttendanceScope({
            actorEmail: input.actorEmail,
            role: 'student',
          })
          if (!fresh.ok) return fresh
          return ok(
            fresh.value.actor.id === actor.id &&
              current.id === sessionId &&
              fresh.value.sessions.some(
                ({ session, course }) =>
                  session.id === sessionId &&
                  course.id === target.course.id &&
                  current.courseId === course.id,
              ),
          )
        },
        codeForSession,
        validateStates,
        attemptId: input.attemptId,
        code: input.code,
        now: instant,
        currentNow: () => instant,
      })
    },

    async getCheckInReceipt(
      input: ActorInput & { attemptId: string; sessionId?: string },
    ) {
      const scope = await getAttendanceScope({
        actorEmail: input.actorEmail,
        role: 'student',
      })
      if (!scope.ok) return scope
      const eligible = new Set(
        scope.value.sessions.map(({ session }) => session.id),
      )
      const id =
        input.sessionId === undefined
          ? ok(undefined)
          : parseUuid(input.sessionId)
      if (!id.ok) return id
      if (id.value !== undefined && !eligible.has(id.value)) return ok(null)
      if (eligible.size === 0) return ok(null)
      const receipt = await attendance.getCheckInReceipt({
        attemptId: input.attemptId,
        sessionId: id.value,
        email: scope.value.actor.email,
        students: [toClassStudent(scope.value.actor)],
      })
      if (!receipt.ok) return receipt
      return ok(
        receipt.value && eligible.has(receipt.value.sessionId)
          ? receipt.value
          : null,
      )
    },

    async listStudentAttendances(input: ActorInput) {
      const scope = await getAttendanceScope({
        actorEmail: input.actorEmail,
        role: 'student',
      })
      if (!scope.ok) return scope
      const sessionIds = new Set(
        scope.value.sessions.map(({ session }) => session.id),
      )
      if (sessionIds.size === 0) return ok([])
      return attendance.listStudentAttendances({
        email: scope.value.actor.email,
        students: [toClassStudent(scope.value.actor)],
        sessionIds,
      })
    },

    async getNextScheduledSession(input: ActorInput) {
      const scope = await getAttendanceScope({
        actorEmail: input.actorEmail,
        role: 'student',
      })
      if (!scope.ok) return scope
      const instant = now()
      const sessions = scope.value.sessions
        .map(({ session, course }) => ({
          session,
          course,
          startsAt: time.toDateTime(session.date, session.startsAt),
        }))
        .sort(
          (left, right) =>
            Date.parse(left.startsAt) - Date.parse(right.startsAt) ||
            left.session.courseId.localeCompare(right.session.courseId) ||
            left.session.id.localeCompare(right.session.id),
        )
      const next = sessions.find(
        ({ startsAt }) => Date.parse(startsAt) > instant,
      )
      const project = ({ session, course }: AssignedSession) => ({
        sessionId: session.id,
        date: session.date,
        startsAt: session.startsAt,
        courseName: course.name,
      })
      if (sessions.length === 0) return ok({ session: null, openSessions: [] })
      const states = await repository.listSessionStates(true)
      if (!states.ok) return states
      const open = new Set(states.value.map(({ sessionId }) => sessionId))
      return ok({
        session: next ? project(next) : null,
        openSessions: sessions
          .filter(({ session }) => open.has(session.id))
          .map(project),
      })
    },
  }
}

function compareSessions(left: ClassSession, right: ClassSession): number {
  return (
    Date.parse(left.startsAt) - Date.parse(right.startsAt) ||
    left.courseId.localeCompare(right.courseId) ||
    left.id.localeCompare(right.id)
  )
}
