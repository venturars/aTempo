import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsString,
  MinLength,
  ValidateBy,
  ValidateNested,
} from 'class-validator'

function isDateOnly(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false

  const [year, month, day] = trimmed.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  date.setUTCFullYear(year)
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

function IsDateOnly() {
  return ValidateBy({
    name: 'isDateOnly',
    validator: {
      validate: isDateOnly,
      defaultMessage: () =>
        'La fecha debe ser YYYY-MM-DD y existir en el calendario.',
    },
  })
}

export class TrendRecordDto {
  @ApiProperty({ example: 'alumno 1' })
  @IsString()
  @MinLength(1)
  student!: string

  @ApiProperty({ example: '2026-09-14' })
  @IsString()
  @IsDateOnly()
  date!: string

  @ApiProperty({ example: 'late' })
  @IsString()
  @MinLength(1)
  status!: string
}

export class TrendRequestDto {
  @ApiProperty({ enum: ['class', 'student'] })
  @IsIn(['class', 'student'])
  scope!: 'class' | 'student'

  @ApiProperty({ type: TrendRecordDto, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => TrendRecordDto)
  records!: TrendRecordDto[]
}
