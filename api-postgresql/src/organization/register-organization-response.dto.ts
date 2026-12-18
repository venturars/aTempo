import { ApiProperty } from '@nestjs/swagger'
import { PersonResponseDto } from '../person/person-response.dto'
import { OrganizationResponseDto } from './organization-response.dto'

export class RegisterOrganizationResponseDto {
  @ApiProperty({ type: OrganizationResponseDto })
  organization!: OrganizationResponseDto

  @ApiProperty({ type: PersonResponseDto })
  admin!: PersonResponseDto
}
