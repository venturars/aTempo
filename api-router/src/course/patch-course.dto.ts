import { ApiPropertyOptional } from '@nestjs/swagger'
import {
  IsArray,
  IsISO8601,
  IsString,
  Matches,
  MinLength,
  ValidateIf,
} from 'class-validator'

const CONTRACT_ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/

export class PatchCourseDto {
  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  name?: string

  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  acronym?: string

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @IsISO8601(
    { strict: true },
    { message: 'La fecha de inicio debe ser una fecha ISO 8601.' },
  )
  start_at?: string

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @IsISO8601(
    { strict: true },
    { message: 'La fecha de fin debe ser una fecha ISO 8601.' },
  )
  end_at?: string

  @ApiPropertyOptional({
    example: '0x0000000000000000000000000000000000000001',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @Matches(CONTRACT_ADDRESS_PATTERN, {
    message:
      'La dirección del contrato debe ser 0x seguido de 40 dígitos hexadecimales.',
  })
  contract_address?: string

  @ApiPropertyOptional({
    type: [String],
    description: 'Conjunto completo de personas matriculadas.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @IsString({ each: true })
  person_ids?: string[]
}
