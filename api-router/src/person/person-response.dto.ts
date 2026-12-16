import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import type {
  InvitationDeliveryStatus,
  InvitationStatus,
  Person,
  PersonForAdministration,
  PersonRole,
} from 'atempo-sdk'

export class PersonResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string

  @ApiProperty({ format: 'uuid' })
  organization_id!: string

  @ApiProperty()
  first_name!: string

  @ApiProperty()
  last_name!: string

  @ApiProperty()
  identification_document!: string

  @ApiProperty()
  email!: string

  @ApiProperty({ type: String, format: 'date', nullable: true })
  birth_date!: string | null

  @ApiProperty({ type: String, nullable: true })
  phone!: string | null

  @ApiProperty({
    isArray: true,
    enum: ['organization_admin', 'teacher', 'student'],
  })
  roles!: PersonRole[]

  @ApiProperty({ enum: ['pending', 'active'] })
  invitation_status!: InvitationStatus
}

export class AdminPersonResponseDto extends PersonResponseDto {
  @ApiPropertyOptional({ enum: ['unsent', 'sending', 'sent', 'failed'] })
  invitation_delivery_status?: InvitationDeliveryStatus

  @ApiPropertyOptional({ type: Boolean })
  invitation_expired?: boolean
}

export function toPersonJson(person: Person): PersonResponseDto {
  return {
    id: person.id,
    organization_id: person.organizationId,
    first_name: person.firstName,
    last_name: person.lastName,
    identification_document: person.identificationDocument,
    email: person.email,
    birth_date: person.birthDate,
    phone: person.phone,
    roles: person.roles,
    invitation_status: person.invitationStatus,
  }
}

export function toAdminPersonJson(
  person: PersonForAdministration,
): AdminPersonResponseDto {
  return {
    ...toPersonJson(person),
    ...(person.invitationDeliveryStatus === undefined
      ? {}
      : { invitation_delivery_status: person.invitationDeliveryStatus }),
    ...(person.invitationExpired === undefined
      ? {}
      : { invitation_expired: person.invitationExpired }),
  }
}
