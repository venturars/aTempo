export type AuthPerson = {
  id: string
  organization_id: string
  roles: ('organization_admin' | 'teacher' | 'student')[]
  invitation_status: 'pending' | 'active'
}

export type AuthUser = { email: string; person?: AuthPerson }
