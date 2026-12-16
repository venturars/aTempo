import { createHash } from 'node:crypto'
import { parseEmail } from '../domain/email'
import type { Person } from '../domain/person'
import {
  invitationDeliveryReservationMs,
  invitationDeliveryStatus,
  invitationLifetimeMs,
  isInvitationExpired,
  isInvitedRole,
  matchesPendingInvitation,
  type InvitationDeliveryOutcome,
  type InvitedRole,
  type PersonForAdministration,
  type PersonInvitation,
  type PersonInvitationRepository,
} from '../domain/person-invitation'
import { isOrganizationAdmin } from '../domain/roles'
import { parseUuid, type Uuid } from '../domain/scalars'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'
import {
  prepareInvitedPerson,
  type InvitePersonDeps,
  type InvitePersonInput,
} from './invite-person'

type InvitationAdministration = {
  readonly organizationId: string
  readonly actorEmail: string
}

export type IssuePersonInvitationInput = InvitePersonInput &
  InvitationAdministration & {
    readonly reserveDelivery?: boolean
  }

export type ReissuePersonInvitationInput = InvitationAdministration & {
  readonly personId: string
  readonly reserveDelivery?: boolean
}

export type CompletePersonInvitationDeliveryInput = InvitationAdministration & {
  readonly personId: string
  readonly attemptId: string
  readonly status: InvitationDeliveryOutcome
}

export type RedeemPersonInvitationInput = {
  readonly token: string
  readonly actorEmail: string
}

export type IssuedPersonInvitation = {
  readonly person: PersonForAdministration
  readonly token: string
  readonly expiresAt: string
  readonly deliveryAttempt?: {
    readonly id: string
    readonly reservedUntil: string
  }
}

type PersonInvitationDeps = InvitePersonDeps & {
  readonly invitations: PersonInvitationRepository
  readonly now: () => number
  readonly generateToken: () => string
  readonly generateAttemptId: () => string
}

export type PersonInvitationDeliveryProjection = (
  person: Person,
) => Promise<PersonForAdministration>

export function createPersonInvitationDeliveryProjection({
  invitations,
  now,
}: {
  invitations: Pick<
    PersonInvitationRepository,
    'findPersonInvitationByPersonId'
  >
  now: () => number
}): PersonInvitationDeliveryProjection {
  return async (person) => {
    if (person.invitationStatus !== 'pending') return person
    const invitation = await invitations.findPersonInvitationByPersonId(
      person.id,
    )
    const checkedAt = now()
    return {
      ...person,
      invitationDeliveryStatus: invitationDeliveryStatus(invitation, checkedAt),
      ...(invitation
        ? { invitationExpired: isInvitationExpired(invitation, checkedAt) }
        : {}),
    }
  }
}

function validInvitationToken(token: unknown): token is string {
  return (
    typeof token === 'string' &&
    token.length === 43 &&
    /^[A-Za-z0-9_-]{43}$/.test(token)
  )
}

function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function missingInvitation(): Result<never> {
  return err(new AppError('NOT_FOUND', 'El enlace de invitación no es válido.'))
}

export function createPersonInvitations(deps: PersonInvitationDeps) {
  async function requireInvitationAdmin(
    input: InvitationAdministration,
  ): Promise<Result<Uuid>> {
    const organizationId = parseUuid(input.organizationId)
    if (!organizationId.ok) return organizationId

    const email = parseEmail(input.actorEmail)
    const actor = email.ok ? await deps.persons.findByEmail(email.value) : null
    if (
      actor?.invitationStatus !== 'active' ||
      actor.organizationId !== organizationId.value ||
      !isOrganizationAdmin(actor.roles)
    ) {
      return err(
        new AppError(
          'FORBIDDEN',
          'Se requiere un administrador de la organización.',
        ),
      )
    }
    return organizationId
  }

  async function issueLink(
    person: Person,
    role: InvitedRole,
    reserveDelivery: boolean,
  ): Promise<Result<IssuedPersonInvitation>> {
    const token = deps.generateToken()
    if (!validInvitationToken(token)) {
      return err(
        new AppError('PERSISTENCE', 'No se pudo emitir la invitación.'),
      )
    }
    const tokenDigest = hashInvitationToken(token)
    if (await deps.invitations.findPersonInvitationByDigest(tokenDigest)) {
      return err(
        new AppError('PERSISTENCE', 'No se pudo emitir la invitación.'),
      )
    }
    const now = deps.now()
    const expiresAt = new Date(now + invitationLifetimeMs).toISOString()
    const invitation: PersonInvitation = {
      tokenDigest,
      email: person.email,
      role,
      expiresAt,
      consumedAt: null,
    }
    if (!reserveDelivery) {
      await deps.invitations.savePersonInvitation(person, invitation)
      return ok({ person, token, expiresAt })
    }
    const id = deps.generateAttemptId()
    const reservedUntil = new Date(
      now + invitationDeliveryReservationMs,
    ).toISOString()
    await deps.invitations.savePersonInvitation(person, {
      ...invitation,
      delivery: { attemptId: id, status: 'sending', reservedUntil },
    })
    return ok({
      person: {
        ...person,
        invitationDeliveryStatus: 'sending',
        invitationExpired: false,
      },
      token,
      expiresAt,
      deliveryAttempt: { id, reservedUntil },
    })
  }

  async function findPersonInOrganization(
    input: InvitationAdministration & { readonly personId: string },
  ): Promise<Result<Person | null>> {
    const organizationId = await requireInvitationAdmin(input)
    if (!organizationId.ok) return organizationId
    const personId = parseUuid(input.personId)
    if (!personId.ok) return personId
    const person = await deps.persons.findById(personId.value)
    return ok(person?.organizationId === organizationId.value ? person : null)
  }

  async function issuePersonInvitation(
    input: IssuePersonInvitationInput,
  ): Promise<Result<IssuedPersonInvitation>> {
    const authorized = await requireInvitationAdmin(input)
    if (!authorized.ok) return authorized
    const prepared = await prepareInvitedPerson(deps, input)
    if (!prepared.ok) return prepared
    return issueLink(
      prepared.value,
      prepared.value.roles[0],
      input.reserveDelivery === true,
    )
  }

  async function reissuePersonInvitation(
    input: ReissuePersonInvitationInput,
  ): Promise<Result<IssuedPersonInvitation>> {
    const found = await findPersonInOrganization(input)
    if (!found.ok) return found
    const person = found.value
    if (!person) return err(new AppError('NOT_FOUND', 'La persona no existe.'))
    if (person.invitationStatus !== 'pending') {
      return err(new AppError('CONFLICT', 'La persona ya está activa.'))
    }
    const [role] = person.roles
    if (
      person.roles.length !== 1 ||
      role === undefined ||
      !isInvitedRole(role)
    ) {
      return err(
        new AppError('VALIDATION', 'El rol de la invitación no es válido.'),
      )
    }
    const invitation = await deps.invitations.findPersonInvitationByPersonId(
      person.id,
    )
    const now = deps.now()
    const status = invitationDeliveryStatus(invitation, now)
    if (status === 'sending') {
      return err(
        new AppError('CONFLICT', 'El envío de la invitación está en curso.'),
      )
    }
    if (
      input.reserveDelivery &&
      status === 'sent' &&
      !isInvitationExpired(invitation, now)
    ) {
      return err(new AppError('CONFLICT', 'La invitación ya se ha enviado.'))
    }
    return issueLink(person, role, input.reserveDelivery === true)
  }

  async function completePersonInvitationDelivery(
    input: CompletePersonInvitationDeliveryInput,
  ): Promise<Result<PersonForAdministration | null>> {
    const found = await findPersonInOrganization(input)
    if (!found.ok) return found
    const person = found.value
    if (person?.invitationStatus !== 'pending') return ok(null)

    const attemptId = parseUuid(input.attemptId)
    if (!attemptId.ok) return attemptId
    if (input.status !== 'sent' && input.status !== 'failed') {
      return err(
        new AppError('VALIDATION', 'El resultado del envío no es válido.'),
      )
    }
    const invitation = await deps.invitations.findPersonInvitationByPersonId(
      person.id,
    )
    if (
      !invitation ||
      invitation.consumedAt !== null ||
      !matchesPendingInvitation(person, invitation) ||
      invitation.delivery?.attemptId !== attemptId.value
    )
      return ok(null)

    if (invitation.delivery.status === 'sending') {
      await deps.invitations.savePersonInvitation(person, {
        ...invitation,
        delivery: { attemptId: attemptId.value, status: input.status },
      })
    } else if (invitation.delivery.status !== input.status) {
      return ok(null)
    }
    return ok({
      ...person,
      invitationDeliveryStatus: input.status,
      invitationExpired: isInvitationExpired(invitation, deps.now()),
    })
  }

  async function redeemPersonInvitation({
    token,
    actorEmail,
  }: RedeemPersonInvitationInput): Promise<Result<Person>> {
    if (!validInvitationToken(token)) {
      return err(
        new AppError('VALIDATION', 'El enlace de invitación no es válido.'),
      )
    }
    const found = await deps.invitations.findPersonInvitationByDigest(
      hashInvitationToken(token),
    )
    if (!found) return missingInvitation()
    const { person, invitation } = found
    const email = parseEmail(actorEmail)
    if (!email.ok || email.value !== invitation.email) {
      return err(
        new AppError('FORBIDDEN', 'El correo no coincide con la invitación.'),
      )
    }
    if (invitation.consumedAt !== null) {
      return err(
        new AppError(
          'CONFLICT',
          'La invitación ya se usó.',
          undefined,
          'INVITATION_ALREADY_USED',
        ),
      )
    }
    if (!matchesPendingInvitation(person, invitation))
      return missingInvitation()

    const now = deps.now()
    if (isInvitationExpired(invitation, now)) {
      return err(
        new AppError(
          'CONFLICT',
          'La invitación ha caducado.',
          undefined,
          'INVITATION_EXPIRED',
        ),
      )
    }
    const active: Person = { ...person, invitationStatus: 'active' }
    await deps.invitations.savePersonInvitation(active, {
      tokenDigest: invitation.tokenDigest,
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expiresAt,
      consumedAt: new Date(now).toISOString(),
    })
    return ok(active)
  }

  return {
    issuePersonInvitation,
    reissuePersonInvitation,
    completePersonInvitationDelivery,
    redeemPersonInvitation,
  }
}
