import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsString,
  Max,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator'

export class PlanningCourseDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf(
    (body: PlanningCourseDto) =>
      body.teacher_id !== undefined || body.teacher_ids === undefined,
  )
  @IsString()
  teacher_id?: string

  @ApiPropertyOptional({ type: [String], format: 'uuid', minItems: 1 })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  teacher_ids?: string[]

  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  student_ids!: string[]
}

export class PatchPlanningCourseDto {
  @ApiPropertyOptional()
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsString()
  @MinLength(1)
  name?: string

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsString()
  teacher_id?: string

  @ApiPropertyOptional({ type: [String], format: 'uuid', minItems: 1 })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  teacher_ids?: string[]

  @ApiPropertyOptional({ type: [String] })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsArray()
  @IsString({ each: true })
  student_ids?: string[]

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    maximum: Number.MAX_SAFE_INTEGER,
  })
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  version!: number
}

export class PlanningCourseResponseDto extends PlanningCourseDto {
  @ApiProperty({ format: 'uuid' })
  declare teacher_id: string

  @ApiProperty({ type: 'integer', minimum: 1 })
  version!: number

  @ApiProperty({ format: 'uuid' })
  id!: string

  @ApiProperty({ format: 'uuid' })
  organization_id!: string
}

class SessionTimesDto {
  @ApiProperty({ example: '09:00' })
  @IsString()
  starts_at!: string

  @ApiProperty({ example: '10:00' })
  @IsString()
  ends_at!: string

  @ApiProperty()
  @IsString()
  room!: string
}

export class ScheduledSessionDto extends SessionTimesDto {
  @ApiProperty({ format: 'date' })
  @IsString()
  date!: string
}

export class PatchScheduledSessionDto extends ScheduledSessionDto {
  @ApiProperty({
    type: 'integer',
    minimum: 1,
    maximum: Number.MAX_SAFE_INTEGER,
  })
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  version!: number
}

export class ScheduledSessionBatchDto extends SessionTimesDto {
  @ApiProperty({ type: [String], format: 'date', minItems: 1, maxItems: 366 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(366)
  @IsString({ each: true })
  dates!: string[]
}

export class ScheduledSessionResponseDto extends PatchScheduledSessionDto {
  @ApiProperty({ format: 'uuid' })
  id!: string

  @ApiProperty({ format: 'uuid' })
  organization_id!: string

  @ApiProperty({ format: 'uuid' })
  course_id!: string
}

export class ScheduledSessionBatchResponseDto {
  @ApiProperty({ type: [ScheduledSessionResponseDto] })
  sessions!: ScheduledSessionResponseDto[]

  @ApiProperty()
  candidate_count!: number

  @ApiProperty()
  skipped_count!: number
}
