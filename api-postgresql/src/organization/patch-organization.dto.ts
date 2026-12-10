import { ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsString, MinLength, ValidateIf } from 'class-validator'

function trimIfString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value
}

// Un campo ausente no se toca. Ninguno admite null.
export class PatchOrganizationDto {
  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) => trimIfString(value))
  @IsString()
  @MinLength(1)
  name?: string

  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) => trimIfString(value))
  @IsString()
  @MinLength(1)
  tax_id?: string
}
