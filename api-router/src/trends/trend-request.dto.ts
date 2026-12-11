import { ApiProperty } from '@nestjs/swagger'
import { parseDateOnly } from 'atempo-sdk'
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

function IsDateOnly() {
  return ValidateBy({
    name: 'isDateOnly',
    validator: {
      validate: (value: unknown) => typeof value === 'string' && parseDateOnly(value).ok,
      defaultMessage: () => 'La fecha debe ser YYYY-MM-DD y existir en el calendario.',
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
