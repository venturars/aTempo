import { ApiProperty } from '@nestjs/swagger'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsString,
  Max,
  Min,
  MinLength,
} from 'class-validator'

export class PlanningCourseDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string

  @ApiProperty({ format: 'uuid' })
  @IsString()
  teacher_id!: string

  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  student_ids!: string[]
}

export class PatchPlanningCourseDto extends PlanningCourseDto {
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

export class PlanningCourseResponseDto extends PatchPlanningCourseDto {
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
