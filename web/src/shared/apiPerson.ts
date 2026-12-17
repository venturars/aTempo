export type ApiRole = 'organization_admin' | 'teacher' | 'student'

export type InvitationDeliveryStatus = 'unsent' | 'sending' | 'sent' | 'failed'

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
  invitation_delivery_status?: InvitationDeliveryStatus
  invitation_expired?: boolean
}
