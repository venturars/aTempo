import { ApiProperty } from '@nestjs/swagger'
import { PersonResponseDto } from '../person/person-response.dto'

export class WebSessionDto {
  @ApiProperty({ example: 'profesor@atempo.test' })
  email!: string

  @ApiProperty({ enum: ['admin', 'student'], example: 'admin' })
  profile!: 'admin' | 'student'

  // La persona de la SDK con ese correo; null si todavía no existe.
  @ApiProperty({ type: PersonResponseDto, nullable: true })
  person!: PersonResponseDto | null
}
