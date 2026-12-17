import { randomUUID } from 'node:crypto'
import { OrganizationRepository } from '../domain/organization-repository'
import { Person } from '../domain/person'
import { isInvitedRole, type InvitedRole } from '../domain/person-invitation'
import { PersonRole } from '../domain/person-role'
import { asUuid, parseUuid } from '../domain/scalars'
import { normalizePersonFields } from '../domain/person-fields'
import { PersonRepository } from '../domain/person-repository'
import { assertUniquePersonKeys } from '../domain/uniqueness'
import { AppError } from '../shared/app-error'
import { err, ok, Result } from '../shared/result'

export type InvitePersonInput = {
  organizationId: string
  firstName: string
  lastName: string
  identificationDocument: string
  email: string
  birthDate?: string | null
  phone?: string | null
  role: PersonRole
}

export type InvitePersonDeps = {
  organizations: OrganizationRepository
  persons: PersonRepository
}

type InvitedPerson = Person & { roles: [InvitedRole] }

export function createInvitePerson(deps: InvitePersonDeps) {
  return async function invitePerson(
    input: InvitePersonInput,
  ): Promise<Result<Person>> {
    const prepared = await prepareInvitedPerson(deps, input)
    if (prepared.ok) await deps.persons.save(prepared.value)
    return prepared
  }
}

export async function prepareInvitedPerson(
  deps: InvitePersonDeps,
  input: InvitePersonInput,
): Promise<Result<InvitedPerson>> {
  const organizationId = parseUuid(input.organizationId)
  if (!organizationId.ok) return organizationId

  const organization = await deps.organizations.findById(organizationId.value)
  if (!organization) {
    return err(new AppError('NOT_FOUND', 'La organización no existe.'))
  }
  if (input.role === 'organization_admin') {
    return err(
      new AppError('VALIDATION', 'No se puede invitar a otro administrador.'),
    )
  }
  if (!isInvitedRole(input.role)) {
    return err(new AppError('VALIDATION', 'El rol no es válido.'))
  }
  const fields = normalizePersonFields(input)
  if (!fields.ok) return fields
  const uniquePerson = await assertUniquePersonKeys(deps.persons, fields.value)
  if (!uniquePerson.ok) return uniquePerson

  return ok({
    id: asUuid(randomUUID()),
    organizationId: organization.id,
    ...fields.value,
    roles: [input.role],
    invitationStatus: 'pending',
  })
}
