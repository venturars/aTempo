import { ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsString, MinLength, ValidateIf } from 'class-validator'

function trimIfString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value
}

// Un campo ausente no se toca. Un null solo lo admiten birth_date y phone.
export class PatchPersonDto {
  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) => trimIfString(value))
  @IsString()
  @MinLength(1)
  identification_document?: string

  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  email?: string

  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) => trimIfString(value))
  @IsString()
  @MinLength(1)
  first_name?: string

  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) => trimIfString(value))
  @IsString()
  @MinLength(1)
  last_name?: string

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '1990-12-09',
    description: 'AAAA-MM-DD',
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  birth_date?: string | null

  @ApiPropertyOptional({ type: String, nullable: true })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  phone?: string | null
}
