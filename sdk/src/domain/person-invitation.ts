import type { Email } from './email'
import type { Person } from './person'
import type { PersonRole } from './person-role'
import type { Uuid } from './scalars'

export type InvitedRole = Extract<PersonRole, 'student' | 'teacher'>

export type InvitationDeliveryOutcome = 'sent' | 'failed'
export type InvitationDeliveryStatus =
  'unsent' | 'sending' | InvitationDeliveryOutcome

type InvitationDelivery =
  | {
      readonly attemptId: string
      readonly status: 'sending'
      readonly reservedUntil: string
    }
  | { readonly attemptId: string; readonly status: InvitationDeliveryOutcome }

export type PersonForAdministration = Person & {
  readonly invitationDeliveryStatus?: InvitationDeliveryStatus
  readonly invitationExpired?: boolean
}

export type PersonInvitation = {
  readonly tokenDigest: string
  readonly email: Email
  readonly role: InvitedRole
  readonly expiresAt: string
  readonly consumedAt: string | null
  readonly delivery?: InvitationDelivery
}

export type PersonInvitationRepository = {
  findPersonInvitationByPersonId(
    personId: Uuid,
  ): Promise<PersonInvitation | null>
  findPersonInvitationByDigest(
    tokenDigest: string,
  ): Promise<{ person: Person; invitation: PersonInvitation } | null>
  savePersonInvitation(
    person: Person,
    invitation: PersonInvitation,
  ): Promise<void>
}

export const invitationLifetimeMs = 48 * 60 * 60 * 1000
export const invitationDeliveryReservationMs = 60 * 1000

export function invitationDeliveryStatus(
  invitation: PersonInvitation | null,
  now: number,
): InvitationDeliveryStatus {
  const delivery = invitation?.delivery
  if (!delivery) return 'unsent'
  if (
    delivery.status === 'sending' &&
    Date.parse(delivery.reservedUntil) <= now
  ) {
    return 'failed'
  }
  return delivery.status
}

export function isInvitationExpired(
  invitation: PersonInvitation | null,
  now: number,
): boolean {
  return invitation !== null && now >= Date.parse(invitation.expiresAt)
}

export function isInvitedRole(role: PersonRole): role is InvitedRole {
  return role === 'student' || role === 'teacher'
}

export function matchesPendingInvitation(
  person: Person,
  invitation: PersonInvitation,
): boolean {
  return (
    person.invitationStatus === 'pending' &&
    person.email === invitation.email &&
    person.roles.length === 1 &&
    person.roles[0] === invitation.role
  )
}
