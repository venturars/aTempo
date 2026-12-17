import type { Email } from './email'
import type { Person } from './person'
import type { PersonRole } from './person-role'

export type InvitedRole = Extract<PersonRole, 'student' | 'teacher'>

export type PersonInvitation = {
  readonly tokenDigest: string
  readonly email: Email
  readonly role: InvitedRole
  readonly expiresAt: string
  readonly consumedAt: string | null
}

export type PersonInvitationRepository = {
  findPersonInvitationByDigest(
    tokenDigest: string,
  ): Promise<{ person: Person; invitation: PersonInvitation } | null>
  savePersonInvitation(
    person: Person,
    invitation: PersonInvitation,
  ): Promise<void>
}

export const invitationLifetimeMs = 48 * 60 * 60 * 1000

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
