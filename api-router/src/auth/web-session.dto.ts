import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import type { WebProfile } from 'atempo-sdk'
import { PersonResponseDto } from '../person/person-response.dto'

export class WebSessionDto {
  @ApiProperty({ example: 'profesor@atempo.test' })
  email!: string

  @ApiProperty({ enum: ['admin', 'student', 'teacher'], example: 'admin' })
  profile!: WebProfile

  @ApiProperty({ type: PersonResponseDto, nullable: true })
  person!: PersonResponseDto | null

  @ApiPropertyOptional({ type: Boolean, example: true })
  demoStudent?: true
}

export class CheckInSessionDto {
  @ApiProperty({ example: 'ada.lopez@clase.test' })
  email!: string

  @ApiProperty({ enum: ['student'] })
  profile!: 'student'

  @ApiProperty({ type: PersonResponseDto, nullable: true })
  person!: null

  @ApiPropertyOptional({ type: Boolean, example: true })
  demoStudent?: true
}

export class InvitationIdentityDto {
  @ApiProperty({ example: 'alumna@example.test' })
  email!: string
}
