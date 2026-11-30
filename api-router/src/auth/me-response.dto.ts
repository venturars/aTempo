import { ApiProperty } from '@nestjs/swagger'
import { PersonResponseDto } from '../person/person-response.dto'

export class MeResponseDto {
  @ApiProperty({ example: 'profesor@atempo.test' })
  email!: string

  // La persona de la SDK con ese correo; null si todavía no existe.
  @ApiProperty({ type: PersonResponseDto, nullable: true })
  person!: PersonResponseDto | null
}
