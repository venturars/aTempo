import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'

class StudentScheduledSessionDto {
  @ApiProperty({ format: 'uuid' })
  session_id!: string

  @ApiProperty({ format: 'date', example: '2026-12-14' })
  date!: string

  @ApiProperty({ pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$', example: '09:00' })
  starts_at!: string

  @ApiProperty({ example: 'AI Engineering' })
  course_name!: string
}

export class StudentScheduledSessionResponseDto {
  @ApiProperty({
    type: StudentScheduledSessionDto,
    nullable: true,
    description: 'Próxima sesión programada, o null si no hay una futura.',
  })
  session!: StudentScheduledSessionDto | null

  @ApiPropertyOptional({
    type: [StudentScheduledSessionDto],
    description: 'Sesiones con la lista abierta de los cursos matriculados.',
  })
  open_sessions?: StudentScheduledSessionDto[]
}
