import { ApiProperty } from '@nestjs/swagger'
import { IsIn, IsUUID } from 'class-validator'

export const PERSON_ROLES = ['organization_admin', 'teacher', 'student']

export class CreatePersonRoleDto {
  @ApiProperty({
    format: 'uuid',
    example: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
  })
  @IsUUID()
  person_id!: string

  @ApiProperty({ enum: PERSON_ROLES, example: 'teacher' })
  @IsIn(PERSON_ROLES)
  role!: string
}
