// La persona tal como la devuelve api-router (GET /people/:personId y GET /auth/me).
// Vive aquí porque la usan la sesión web y la administración.

export type ApiRole = 'organization_admin' | 'teacher' | 'student'

export type ApiPerson = {
  id: string
  organization_id: string
  first_name: string
  last_name: string
  identification_document: string
  email: string
  birth_date: string | null
  phone: string | null
  roles: ApiRole[]
  invitation_status: 'pending' | 'active'
}
