import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsOptional, IsString, MinLength } from 'class-validator'

function trimIfString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value
}

export class CreatePersonDto {
  @ApiProperty()
  @Transform(({ value }) => trimIfString(value))
  @IsString()
  @MinLength(1)
  identification_document!: string

  @ApiProperty()
  @IsString()
  @MinLength(1)
  email!: string

  @ApiProperty()
  @Transform(({ value }) => trimIfString(value))
  @IsString()
  @MinLength(1)
  first_name!: string

  @ApiProperty()
  @Transform(({ value }) => trimIfString(value))
  @IsString()
  @MinLength(1)
  last_name!: string

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '1990-12-09',
    description: 'AAAA-MM-DD',
  })
  @IsOptional()
  @IsString()
  birth_date?: string | null

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  phone?: string | null
}
