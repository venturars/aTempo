import { ApiProperty } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import {
  IsDefined,
  IsOptional,
  IsString,
  MinLength,
  ValidateNested,
} from 'class-validator'

function trimIfString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value
}

export class CreateOrganizationAdminDto {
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

  @ApiProperty({
    required: false,
    type: String,
    nullable: true,
    example: '1990-12-09',
    description: 'AAAA-MM-DD',
  })
  @IsOptional()
  @IsString()
  birth_date?: string | null

  @ApiProperty({ required: false, type: String, nullable: true })
  @IsOptional()
  @IsString()
  phone?: string | null
}

export class CreateOrganizationDto {
  @ApiProperty()
  @Transform(({ value }) => trimIfString(value))
  @IsString()
  @MinLength(1)
  name!: string

  @ApiProperty()
  @Transform(({ value }) => trimIfString(value))
  @IsString()
  @MinLength(1)
  tax_id!: string

  @ApiProperty({ type: () => CreateOrganizationAdminDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => CreateOrganizationAdminDto)
  admin!: CreateOrganizationAdminDto
}
