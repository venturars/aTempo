import { parseEmail } from '../domain/email'
import type { PersonRepository } from '../domain/person-repository'
import { planningTeacherIds } from '../domain/planning'
import type { PlanningRepository } from '../domain/planning-repository'
import { isStudent, isTeacher } from '../domain/roles'
import type { ClassStudent } from '../domain/attendance-record'
import type { ClassSession } from '../domain/class-session'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'

export type TeacherAttendanceContext = {
  readonly session: ClassSession
  readonly students: ClassStudent[]
}

const madridOffset = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Madrid',
  timeZoneName: 'shortOffset',
})

function offsetAt(instant: number): number {
  const zone = madridOffset
    .formatToParts(instant)
    .find((part) => part.type === 'timeZoneName')?.value
  if (zone === 'GMT') return 0
  const match = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(zone ?? '')
  if (!match) throw new Error('No se puede calcular la zona horaria de Madrid.')
  return (
    (match[1] === '-' ? -1 : 1) *
    (Number(match[2]) * 60 + Number(match[3] ?? 0))
  )
}

function madridLocalInstant(date: string, time: string): Result<string> {
  const civil = `${date}T${time}:00`
  const utc = Date.parse(`${civil}Z`)
  if (!Number.isFinite(utc))
    return err(
      new AppError(
        'VALIDATION',
        'La fecha o la hora de la sesión no es válida.',
      ),
    )
  const day = 24 * 60 * 60 * 1000
  const offsets = new Set([
    offsetAt(utc - day),
    offsetAt(utc),
    offsetAt(utc + day),
  ])
  // On the autumn clock change the earlier occurrence is deterministic.
  const possible = [...offsets]
    .filter((offset) => offsetAt(utc - offset * 60_000) === offset)
    .sort((a, b) => b - a)
  const offset = possible[0]
  if (offset === undefined)
    return err(
      new AppError(
        'VALIDATION',
        'La hora de la sesión no existe en la zona horaria de Madrid.',
      ),
    )
  const absolute = Math.abs(offset)
  const zone = `${offset < 0 ? '-' : '+'}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`
  return ok(`${civil}${zone}`)
}

export function createGetTeacherAttendanceContexts({
  persons,
  planning,
}: {
  persons: Pick<PersonRepository, 'findByEmail' | 'listByOrganization'>
  planning: Pick<PlanningRepository, 'listCourses' | 'listSessions'>
}) {
  return async function getTeacherAttendanceContexts(input: {
    actorEmail: string
    date?: string
    sessionId?: string
    courseId?: string
  }): Promise<Result<TeacherAttendanceContext[]>> {
    const email = parseEmail(input.actorEmail)
    const teacher = email.ok ? await persons.findByEmail(email.value) : null
    if (teacher?.invitationStatus !== 'active' || !isTeacher(teacher.roles)) {
      return err(
        new AppError('FORBIDDEN', 'Se requiere un perfil de profesor.'),
      )
    }

    const organizationId = teacher.organizationId
    const people = await persons.listByOrganization(organizationId)
    const contexts: TeacherAttendanceContext[] = []
    for (const course of planning.listCourses(organizationId)) {
      if (
        course.organizationId !== organizationId ||
        !planningTeacherIds(course).includes(teacher.id) ||
        (input.courseId !== undefined && course.id !== input.courseId)
      )
        continue
      const students = people
        .filter(
          (person) =>
            person.organizationId === organizationId &&
            person.invitationStatus === 'active' &&
            isStudent(person.roles) &&
            course.studentIds.includes(person.id),
        )
        .map((person) => ({
          studentId: person.id,
          name: `${person.firstName} ${person.lastName}`,
          email: person.email,
        }))
      for (const planned of planning.listSessions(course.id)) {
        if (
          planned.organizationId !== organizationId ||
          planned.courseId !== course.id ||
          (input.date !== undefined && planned.date !== input.date) ||
          (input.sessionId !== undefined && planned.id !== input.sessionId)
        )
          continue
        const startsAt = madridLocalInstant(planned.date, planned.startsAt)
        if (!startsAt.ok) return startsAt
        const endsAt = madridLocalInstant(planned.date, planned.endsAt)
        if (!endsAt.ok) return endsAt
        contexts.push({
          session: {
            id: planned.id,
            courseId: course.id,
            courseName: course.name,
            startsAt: startsAt.value,
            endsAt: endsAt.value,
            room: planned.room,
            state: 'scheduled',
            lateMinutes: 10,
          },
          students,
        })
      }
    }
    return ok(contexts)
  }
}

export function createGetTeacherCourseContext({
  persons,
  planning,
}: {
  persons: Pick<PersonRepository, 'findByEmail' | 'listByOrganization'>
  planning: Pick<PlanningRepository, 'listCourses'>
}) {
  return async function getTeacherCourseContext(input: {
    actorEmail: string
    courseId: string
  }): Promise<
    Result<{
      course: {
        id: string
        courseName: string
        teacherEmail: string
        startsAt: string
        endsAt: string
      }
      students: ClassStudent[]
    } | null>
  > {
    const email = parseEmail(input.actorEmail)
    const teacher = email.ok ? await persons.findByEmail(email.value) : null
    if (teacher?.invitationStatus !== 'active' || !isTeacher(teacher.roles)) {
      return err(
        new AppError('FORBIDDEN', 'Se requiere un perfil de profesor.'),
      )
    }
    const course = planning
      .listCourses(teacher.organizationId)
      .find(
        (candidate) =>
          candidate.id === input.courseId &&
          candidate.organizationId === teacher.organizationId &&
          planningTeacherIds(candidate).includes(teacher.id),
      )
    if (!course) return ok(null)
    const students = (await persons.listByOrganization(teacher.organizationId))
      .filter(
        (person) =>
          person.organizationId === teacher.organizationId &&
          person.invitationStatus === 'active' &&
          isStudent(person.roles) &&
          course.studentIds.includes(person.id),
      )
      .map((person) => ({
        studentId: person.id,
        name: `${person.firstName} ${person.lastName}`,
        email: person.email,
      }))
    return ok({
      course: {
        id: course.id,
        courseName: course.name,
        teacherEmail: teacher.email,
        startsAt: '00:00',
        endsAt: '23:59',
      },
      students,
    })
  }
}
