import { ApiProperty } from '@nestjs/swagger'

export class StudentScheduledSessionResponseDto {
  @ApiProperty({
    type: 'object',
    nullable: true,
    description: 'Próxima sesión programada, o null si no hay una futura.',
    additionalProperties: false,
    selfRequired: true,
    required: ['date', 'starts_at', 'course_name'],
    properties: {
      date: { type: 'string', format: 'date', example: '2026-12-14' },
      starts_at: {
        type: 'string',
        pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$',
        example: '09:00',
      },
      course_name: { type: 'string', example: 'AI Engineering' },
    },
  })
  session!: {
    date: string
    starts_at: string
    course_name: string
  } | null
}
