import { createHash, randomUUID } from 'node:crypto'
import { parseTaxId } from '../domain/identifier'
import { parseNonEmptyText } from '../domain/text'
import { Organization } from '../domain/organization'
import { OrganizationRepository } from '../domain/organization-repository'
import { Person } from '../domain/person'
import { asUuid, parseUuid, type Uuid } from '../domain/scalars'
import { parseEmail } from '../domain/email'
import { normalizePersonFields } from '../domain/person-fields'
import { PersonRepository } from '../domain/person-repository'
import { assertUniquePersonKeys, assertUniqueTaxId } from '../domain/uniqueness'
import { AppError } from '../shared/app-error'
import { err, ok, Result } from '../shared/result'

export type CreateOrganizationInput = {
  name: string
  taxId: string
  firstName: string
  lastName: string
  identificationDocument: string
  email: string
  birthDate?: string | null
  phone?: string | null
  idempotency?: {
    key: string
    previousKey?: string
    actorEmail: string
    actorId: string
  }
}

export type CreateOrganizationValue = {
  organization: Organization
  person: Person
}

export type CreateOrganizationDeps = {
  organizations: OrganizationRepository
  persons: PersonRepository
}

function attemptId(actor: string, key: string, entity: string): Uuid {
  const hash = createHash('sha256')
    .update(JSON.stringify([actor, key, entity]))
    .digest('hex')
  return asUuid(
    `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`,
  )
}

export function createCreateOrganization(deps: CreateOrganizationDeps) {
  const pending = new Map<string, Promise<unknown>>()
  async function createOrganization(
    input: CreateOrganizationInput,
  ): Promise<Result<CreateOrganizationValue>> {
    const name = parseNonEmptyText(input.name, 'El nombre')
    if (!name.ok) return name
    const taxId = parseTaxId(input.taxId)
    if (!taxId.ok) return taxId
    const fields = normalizePersonFields(input)
    if (!fields.ok) return fields

    let organizationId = asUuid(randomUUID())
    let personId = asUuid(randomUUID())
    if (input.idempotency !== undefined) {
      const key = parseUuid(input.idempotency.key)
      const actor = parseEmail(input.idempotency.actorEmail)
      if (
        !key.ok ||
        key.value[14]?.toLowerCase() !== '4' ||
        !actor.ok ||
        actor.value !== fields.value.email ||
        input.idempotency.actorId.trim() === ''
      ) {
        return err(
          new AppError('VALIDATION', 'El intento de alta no es válido.'),
        )
      }
      organizationId = attemptId(
        input.idempotency.actorId,
        key.value.toLowerCase(),
        'organization',
      )
      personId = attemptId(
        input.idempotency.actorId,
        key.value.toLowerCase(),
        'person',
      )
      const previousKey = input.idempotency.previousKey
      if (previousKey !== undefined) {
        const parsed = parseUuid(previousKey)
        if (!parsed.ok || parsed.value[14]?.toLowerCase() !== '4')
          return err(
            new AppError('VALIDATION', 'El intento de alta no es válido.'),
          )
      }
      const previousKeys = [
        ...new Set(
          [key.value.toLowerCase(), previousKey?.toLowerCase()].filter(
            (value): value is string => value !== undefined,
          ),
        ),
      ]
      for (const previousKey of previousKeys) {
        const previousOrganizationId = attemptId(
          input.idempotency.actorId,
          previousKey,
          'organization',
        )
        const previousPersonId = attemptId(
          input.idempotency.actorId,
          previousKey,
          'person',
        )
        const previousOrganization = await deps.organizations.findById(
          previousOrganizationId,
        )
        const previousPerson = await deps.persons.findById(previousPersonId)
        if (!previousOrganization && !previousPerson) continue

        if (
          previousOrganization?.name === name.value &&
          previousOrganization.taxId === taxId.value &&
          previousPerson?.organizationId === previousOrganizationId &&
          previousPerson.firstName === fields.value.firstName &&
          previousPerson.lastName === fields.value.lastName &&
          previousPerson.identificationDocument ===
            fields.value.identificationDocument &&
          previousPerson.email === fields.value.email &&
          previousPerson.birthDate === fields.value.birthDate &&
          previousPerson.phone === fields.value.phone &&
          previousPerson.invitationStatus === 'active' &&
          previousPerson.roles.includes('organization_admin')
        )
          return ok({
            organization: previousOrganization,
            person: previousPerson,
          })
        return err(new AppError('CONFLICT', 'El intento de alta no coincide.'))
      }
    }

    const uniqueTax = await assertUniqueTaxId(deps.organizations, taxId.value)
    if (!uniqueTax.ok) return uniqueTax
    const uniquePerson = await assertUniquePersonKeys(
      deps.persons,
      fields.value,
    )
    if (!uniquePerson.ok) return uniquePerson

    const organization: Organization = {
      id: organizationId,
      name: name.value,
      taxId: taxId.value,
    }
    const person: Person = {
      id: personId,
      organizationId: organization.id,
      ...fields.value,
      roles: ['organization_admin'],
      invitationStatus: 'active',
    }
    await deps.organizations.save(organization)
    await deps.persons.save(person)
    return ok({ organization, person })
  }
  return async function createOrganizationForAttempt(
    input: CreateOrganizationInput,
  ): Promise<Result<CreateOrganizationValue>> {
    if (!input.idempotency) return createOrganization(input)
    const lockKey = JSON.stringify([
      input.idempotency.actorId,
      input.idempotency.key.toLowerCase(),
    ])
    const previous = pending.get(lockKey)
    const operation = previous
      ? previous.catch(() => undefined).then(() => createOrganization(input))
      : createOrganization(input)
    pending.set(lockKey, operation)
    try {
      return await operation
    } finally {
      if (pending.get(lockKey) === operation) pending.delete(lockKey)
    }
  }
}
