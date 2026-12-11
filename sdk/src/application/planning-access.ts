import { parseEmail } from '../domain/email'
import type { PersonRepository } from '../domain/person-repository'
import type { PlanningCourse } from '../domain/planning'
import type { PlanningRepository } from '../domain/planning-repository'
import { isOrganizationAdmin } from '../domain/roles'
import { parseUuid, type Uuid } from '../domain/scalars'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'

export type PlanningAccess = { organizationId: string; actorEmail: string }
export type PlanningCourseAccess = PlanningAccess & { courseId: string }

export function createPlanningAccess(
  persons: PersonRepository,
  planning: PlanningRepository,
) {
  async function requireOrganization(
    input: PlanningAccess,
  ): Promise<Result<Uuid>> {
    const organization = parseUuid(input.organizationId)
    if (!organization.ok) return organization
    const email = parseEmail(input.actorEmail)
    const person = email.ok ? await persons.findByEmail(email.value) : null
    if (
      !person ||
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
    return organization
  }

  async function requireCourse(
    input: PlanningCourseAccess,
  ): Promise<Result<PlanningCourse>> {
    const organization = await requireOrganization(input)
    if (!organization.ok) return organization
    const courseId = parseUuid(input.courseId)
    if (!courseId.ok) return courseId
    const course = planning.findCourse(courseId.value)
    if (!course || course.organizationId !== organization.value) {
      return err(new AppError('NOT_FOUND', 'El curso no existe.'))
    }
    return ok(course)
  }

  return { requireOrganization, requireCourse }
}
