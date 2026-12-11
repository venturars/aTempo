import { ApiProperty } from '@nestjs/swagger'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsString,
  MinLength,
} from 'class-validator'
import type { ScheduledSession, ScheduledSessionBatch } from 'atempo-sdk'

class ScheduledSessionFieldsDto {
  @ApiProperty({ example: '09:00' })
  @IsString()
  start_time!: string

  @ApiProperty({ example: '10:00' })
  @IsString()
  end_time!: string

  @ApiProperty()
  @IsString()
  @MinLength(1)
  room!: string
}

export class ScheduledSessionDto extends ScheduledSessionFieldsDto {
  @ApiProperty({ type: String, format: 'date' })
  @IsString()
  date!: string
}

export class CreateScheduledSessionBatchDto extends ScheduledSessionFieldsDto {
  @ApiProperty({
    type: [String],
    minItems: 1,
    maxItems: 366,
    example: ['2026-03-02'],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(366)
  @IsString({ each: true })
  dates!: string[]
}

export class ScheduledSessionResponseDto extends ScheduledSessionDto {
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

export function toScheduledSessionJson(
  session: ScheduledSession,
): ScheduledSessionResponseDto {
  return {
    id: session.id,
    organization_id: session.organizationId,
    course_id: session.courseId,
    date: session.date,
    start_time: session.startTime,
    end_time: session.endTime,
    room: session.room,
  }
}

export function toScheduledSessionBatchJson(
  batch: ScheduledSessionBatch,
): ScheduledSessionBatchResponseDto {
  return {
    sessions: batch.sessions.map(toScheduledSessionJson),
    candidate_count: batch.candidateCount,
    skipped_count: batch.skippedCount,
  }
}
