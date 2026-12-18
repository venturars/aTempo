import { parseEmail } from '../domain/email'
import type { Person } from '../domain/person'
import type { PersonRepository } from '../domain/person-repository'
import type { PlanningCourse } from '../domain/planning'
import type { PlanningRepository } from '../domain/planning-repository'
import { isOrganizationAdmin } from '../domain/roles'
import { parseUuid } from '../domain/scalars'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'

export type PlanningAccess = { organizationId: string; actorEmail: string }
export type PlanningCourseAccess = PlanningAccess & { courseId: string }

export function createPlanningAccess(
  persons: PersonRepository,
  planning: PlanningRepository,
) {
  async function requirePlanningAdmin(
    input: PlanningAccess,
  ): Promise<Result<Person>> {
    const organization = parseUuid(input.organizationId)
    if (!organization.ok) return organization
    const email = parseEmail(input.actorEmail)
    const person = email.ok ? await persons.findByEmail(email.value) : null
    if (
      person?.invitationStatus !== 'active' ||
      person.organizationId !== organization.value ||
      !isOrganizationAdmin(person.roles)
    ) {
      return err(
        new AppError(
          'FORBIDDEN',
          'Se requiere un administrador de la organización.',
        ),
      )
    }
    return ok(person)
  }

  async function requireCourse(
    input: PlanningCourseAccess,
  ): Promise<Result<PlanningCourse>> {
    const admin = await requirePlanningAdmin(input)
    if (!admin.ok) return admin
    const courseId = parseUuid(input.courseId)
    if (!courseId.ok) return courseId
    const course = planning.findCourse(courseId.value)
    if (!course || course.organizationId !== admin.value.organizationId) {
      return err(new AppError('NOT_FOUND', 'El curso no existe.'))
    }
    return ok(course)
  }

  return { requirePlanningAdmin, requireCourse }
}
