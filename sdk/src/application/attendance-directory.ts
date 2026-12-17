import { parseEmail } from '../domain/email'
import type { OrganizationRepository } from '../domain/organization-repository'
import type { Person } from '../domain/person'
import type { PersonRepository } from '../domain/person-repository'
import { planningTeacherIds, type PlanningCourse } from '../domain/planning'
import type { PlanningRepository } from '../domain/planning-repository'
import { isStudent, isTeacher } from '../domain/roles'
import { AppError } from '../shared/app-error'
import { err, ok } from '../shared/result'

type AttendanceRole = 'teacher' | 'student'

export type AttendanceScopeInput = {
  readonly actorEmail: string
  readonly role: AttendanceRole
}

export function toClassStudent(person: Person) {
  return {
    studentId: person.id,
    name: `${person.firstName} ${person.lastName}`,
    email: person.email,
  }
}

export function createAttendanceDirectory({
  persons,
  organizations,
  planning,
}: {
  persons: PersonRepository
  organizations: Pick<OrganizationRepository, 'findById'>
  planning: PlanningRepository
}) {
  return async function getAttendanceScope({
    actorEmail,
    role,
  }: AttendanceScopeInput) {
    const email = parseEmail(actorEmail)
    const actor = email.ok ? await persons.findByEmail(email.value) : null
    const hasRole = role === 'teacher' ? isTeacher : isStudent
    if (
      !actor ||
      actor.invitationStatus !== 'active' ||
      !hasRole(actor.roles) ||
      !(await organizations.findById(actor.organizationId))
    ) {
      return err<never>(
        new AppError(
          'FORBIDDEN',
          'Se requiere un perfil activo para esta operación.',
        ),
      )
    }

    const { organizationId } = actor
    const courses = planning.listCourses(organizationId).filter((course) => {
      if (course.organizationId !== organizationId) return false
      return role === 'teacher'
        ? planningTeacherIds(course).includes(actor.id)
        : course.studentIds.includes(actor.id)
    })
    const sessions = courses.flatMap((course) =>
      planning
        .listSessions(course.id)
        .filter(
          (session) =>
            session.courseId === course.id &&
            session.organizationId === organizationId,
        )
        .map((session) => ({ session, course })),
    )

    async function listCourseStudents(course: PlanningCourse) {
      const people = await peopleInCourse(persons, course)
      return people.map(toClassStudent)
    }

    return ok({ actor, courses, sessions, listCourseStudents })
  }
}

async function peopleInCourse(
  persons: PersonRepository,
  course: PlanningCourse,
) {
  const people = await persons.listByOrganization(course.organizationId)
  const studentIds = new Set(course.studentIds)
  return people.filter(
    (person) =>
      person.organizationId === course.organizationId &&
      person.invitationStatus === 'active' &&
      isStudent(person.roles) &&
      studentIds.has(person.id),
  )
}

export type GetAttendanceScope = ReturnType<typeof createAttendanceDirectory>
