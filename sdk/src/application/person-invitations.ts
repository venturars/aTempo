import { createHash } from 'node:crypto'
import { parseEmail } from '../domain/email'
import type { Person } from '../domain/person'
import {
  invitationLifetimeMs,
  isInvitedRole,
  matchesPendingInvitation,
  type InvitedRole,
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
  InvitationAdministration

export type ReissuePersonInvitationInput = InvitationAdministration & {
  readonly personId: string
}

export type RedeemPersonInvitationInput = {
  readonly token: string
  readonly actorEmail: string
}

export type IssuedPersonInvitation = {
  readonly person: Person
  readonly token: string
  readonly expiresAt: string
}

type PersonInvitationDeps = InvitePersonDeps & {
  readonly invitations: PersonInvitationRepository
  readonly now: () => number
  readonly generateToken: () => string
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
    const expiresAt = new Date(deps.now() + invitationLifetimeMs).toISOString()
    await deps.invitations.savePersonInvitation(person, {
      tokenDigest,
      email: person.email,
      role,
      expiresAt,
      consumedAt: null,
    })
    return ok({ person, token, expiresAt })
  }

  async function issuePersonInvitation(
    input: IssuePersonInvitationInput,
  ): Promise<Result<IssuedPersonInvitation>> {
    const authorized = await requireInvitationAdmin(input)
    if (!authorized.ok) return authorized
    const prepared = await prepareInvitedPerson(deps, input)
    if (!prepared.ok) return prepared
    return issueLink(prepared.value, prepared.value.roles[0])
  }

  async function reissuePersonInvitation(
    input: ReissuePersonInvitationInput,
  ): Promise<Result<IssuedPersonInvitation>> {
    const organizationId = await requireInvitationAdmin(input)
    if (!organizationId.ok) return organizationId
    const personId = parseUuid(input.personId)
    if (!personId.ok) return personId
    const person = await deps.persons.findById(personId.value)
    if (person?.organizationId !== organizationId.value) {
      return err(new AppError('NOT_FOUND', 'La persona no existe.'))
    }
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
    return issueLink(person, role)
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
    if (now >= Date.parse(invitation.expiresAt)) {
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
      ...invitation,
      consumedAt: new Date(now).toISOString(),
    })
    return ok(active)
  }

  return {
    issuePersonInvitation,
    reissuePersonInvitation,
    redeemPersonInvitation,
  }
}
