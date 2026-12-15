import { parseEmail } from '../domain/email'
import type {
  OperationalSession,
  OperationalSessionRepository,
  OperationalSessionWithAttendances,
} from '../domain/operational-session-repository'
import {
  composeOrganizationDashboard,
  isSessionInMonth,
  parseTimeZone,
  type OrganizationDashboard,
} from '../domain/organization-dashboard'
import type { OrganizationRepository } from '../domain/organization-repository'
import type { PersonRepository } from '../domain/person-repository'
import type { PlanningRepository } from '../domain/planning-repository'
import { isOrganizationAdmin } from '../domain/roles'
import type { DateOnly } from '../domain/scalars'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'

export type GetOrganizationDashboardInput = {
  readonly actorEmail: string
  readonly today: DateOnly
  readonly timeZone: string
}

export type GetOrganizationDashboardDeps = {
  readonly organizations: Pick<OrganizationRepository, 'findById'>
  readonly persons: Pick<PersonRepository, 'findByEmail' | 'listByOrganization'>
  readonly planning: Pick<PlanningRepository, 'listCourses'>
  readonly operationalSessions: OperationalSessionRepository
}

function adminRequired(): Result<never> {
  return err(
    new AppError(
      'FORBIDDEN',
      'Se requiere un administrador de la organización.',
    ),
  )
}

export function createGetOrganizationDashboard({
  organizations,
  persons,
  planning,
  operationalSessions,
}: GetOrganizationDashboardDeps) {
  async function listSessions(
    courseIds: readonly string[],
  ): Promise<Result<OperationalSession[]>> {
    const listed = await Promise.all(
      courseIds.map((courseId) =>
        operationalSessions.listSessionsByCourse(courseId),
      ),
    )
    const sessions: OperationalSession[] = []
    for (const result of listed) {
      if (!result.ok) return result
      sessions.push(...result.value)
    }
    return ok(sessions)
  }

  // Solo las sesiones cerradas cuentan en las métricas y necesitan registros.
  async function loadAttendances(
    sessions: readonly OperationalSession[],
  ): Promise<Result<OperationalSessionWithAttendances[]>> {
    const loaded = await Promise.all(
      sessions.map(async (session) =>
        session.status === 'closed'
          ? operationalSessions.findSessionWithAttendances(session.id)
          : ok({ session, attendances: [] }),
      ),
    )
    const found: OperationalSessionWithAttendances[] = []
    for (const result of loaded) {
      if (!result.ok) return result
      // `null`: la sesión se borró después de listarla.
      if (result.value) found.push(result.value)
    }
    return ok(found)
  }

  return async function getOrganizationDashboard({
    actorEmail,
    today,
    timeZone,
  }: GetOrganizationDashboardInput): Promise<Result<OrganizationDashboard>> {
    const email = parseEmail(actorEmail)
    const actor = email.ok ? await persons.findByEmail(email.value) : null
    if (
      !actor ||
      actor.invitationStatus !== 'active' ||
      !isOrganizationAdmin(actor.roles)
    ) {
      return adminRequired()
    }
    const organization = await organizations.findById(actor.organizationId)
    if (!organization) return adminRequired()
    const zone = parseTimeZone(timeZone)
    if (!zone.ok) return zone

    const courses = planning.listCourses(organization.id)
    const listed = await listSessions(courses.map((course) => course.id))
    if (!listed.ok) return listed
    const monthSessions = listed.value.filter((session) =>
      isSessionInMonth({ session, today, timeZone: zone.value }),
    )
    const sessions = await loadAttendances(monthSessions)
    if (!sessions.ok) return sessions

    return ok(
      composeOrganizationDashboard({
        organization,
        profile: actor,
        people: await persons.listByOrganization(organization.id),
        courses,
        sessions: sessions.value,
        today,
        timeZone: zone.value,
      }),
    )
  }
}
