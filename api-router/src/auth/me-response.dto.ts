import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { PersonResponseDto } from '../person/person-response.dto'

export class MeResponseDto {
  @ApiProperty({ example: 'profesor@atempo.test' })
  email!: string

  @ApiProperty({ type: PersonResponseDto, nullable: true })
  person!: PersonResponseDto | null

  @ApiPropertyOptional({
    description: 'El perfil de ejemplo está habilitado para esta identidad.',
    example: true,
  })
  demoAccount?: boolean
}
