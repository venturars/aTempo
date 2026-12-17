export type AuthLogoutResult = void | 'refresh-token-read-failed'

export type AuthPerson = {
  id: string
  organization_id: string
  first_name?: string
  last_name?: string
  roles: ('organization_admin' | 'teacher' | 'student')[]
  invitation_status: 'pending' | 'active'
}

export type AuthUser = { email: string; person?: AuthPerson; demoAccount?: boolean }

export type AuthCredentials = { email: string; password: string }

export type InvitationPrompt = { id: number; state: 'ready' | 'invalid' | 'unconfigured' }

export type InvitationFailure =
  | 'credentials'
  | 'secure-storage'
  | 'password-policy'
  | 'existing-account'
  | 'forbidden'
  | 'invalid-link'
  | 'expired'
  | 'used'
  | 'unavailable'

export type InvitationResult =
  | { kind: 'accepted'; user: AuthUser }
  | { kind: 'registered' }
  | { kind: 'failed'; reason: InvitationFailure }
