export type AuthLogoutResult = void | 'refresh-token-read-failed'

export type AuthPerson = {
  id: string
  organization_id: string
  first_name?: string
  last_name?: string
  roles: ('organization_admin' | 'teacher' | 'student')[]
  invitation_status: 'pending' | 'active'
}

export type AuthUser = { email: string; person?: AuthPerson }
