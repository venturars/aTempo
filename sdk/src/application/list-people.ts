import { OrganizationRepository } from '../domain/organization-repository'
import type { PersonForAdministration } from '../domain/person-invitation'
import { PersonRepository } from '../domain/person-repository'
import { parseUuid } from '../domain/scalars'
import { AppError } from '../shared/app-error'
import { err, ok, Result } from '../shared/result'
import type { PersonInvitationDeliveryProjection } from './person-invitations'

export type ListPeopleInput = {
  organizationId: string
  includeInvitationDelivery?: boolean
}

export type ListPeopleDeps = {
  organizations: OrganizationRepository
  persons: PersonRepository
  projectInvitationDelivery?: PersonInvitationDeliveryProjection
}

export function createListPeople(deps: ListPeopleDeps) {
  return async function listPeople({
    organizationId,
    includeInvitationDelivery,
  }: ListPeopleInput): Promise<Result<PersonForAdministration[]>> {
    const parsedId = parseUuid(organizationId)
    if (!parsedId.ok) return parsedId

    const organization = await deps.organizations.findById(parsedId.value)
    if (!organization) {
      return err(new AppError('NOT_FOUND', 'La organización no existe.'))
    }
    const people = await deps.persons.listByOrganization(parsedId.value)
    if (!includeInvitationDelivery || !deps.projectInvitationDelivery)
      return ok(people)

    return ok(await Promise.all(people.map(deps.projectInvitationDelivery)))
  }
}
