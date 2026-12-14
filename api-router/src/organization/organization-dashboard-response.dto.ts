import { ApiProperty } from '@nestjs/swagger'
import type {
  AttendancePattern,
  CourseMetric,
  OrganizationCourse,
  OrganizationDashboard,
  PendingKind,
  QualityNote,
  ReviewStudent,
} from 'atempo-sdk'

class DashboardPeriodDto {
  @ApiProperty({ format: 'date', example: '2026-12-01' })
  from!: string

  @ApiProperty({ format: 'date', example: '2026-12-31' })
  to!: string
}

class DashboardProfileDto {
  @ApiProperty()
  name!: string

  @ApiProperty()
  initials!: string

  @ApiProperty({ enum: ['organization.roles.administration'] })
  role!: OrganizationDashboard['profile']['role']
}

class CourseMetricDto implements CourseMetric {
  @ApiProperty({ type: Number, nullable: true })
  count!: number | null

  @ApiProperty({ type: Number, nullable: true })
  base!: number | null

  @ApiProperty({ type: Number, nullable: true })
  percentage!: number | null
}

class DashboardCourseDto implements OrganizationCourse {
  @ApiProperty()
  id!: string

  @ApiProperty()
  name!: string

  @ApiProperty()
  teacher!: string

  @ApiProperty({ type: CourseMetricDto })
  absences!: CourseMetricDto

  @ApiProperty()
  justifiedAbsences!: number

  @ApiProperty({ type: CourseMetricDto })
  delays!: CourseMetricDto

  @ApiProperty()
  provisional!: boolean
}

class AttendancePatternDto implements AttendancePattern {
  @ApiProperty({ enum: ['absence', 'delay'] })
  kind!: AttendancePattern['kind']

  @ApiProperty()
  count!: number

  @ApiProperty()
  sessions!: number
}

class ReviewStudentDto implements ReviewStudent {
  @ApiProperty()
  id!: string

  @ApiProperty()
  name!: string

  @ApiProperty()
  initials!: string

  @ApiProperty()
  course!: string

  @ApiProperty({ type: [AttendancePatternDto] })
  patterns!: AttendancePatternDto[]

  @ApiProperty()
  provisional!: boolean
}

class DashboardPendingDto {
  @ApiProperty({ enum: ['justifications', 'corrections', 'openSessions'] })
  kind!: PendingKind

  @ApiProperty()
  count!: number
}

class QualityNoteDto implements QualityNote {
  @ApiProperty({
    enum: [
      'organization.quality.noClosedSessions',
      'organization.quality.closedSessionsOnly',
      'organization.quality.missingRecords',
      'organization.quality.unknownBase',
    ],
  })
  key!: QualityNote['key']

  @ApiProperty({
    type: 'object',
    selfRequired: false,
    additionalProperties: {
      oneOf: [{ type: 'string' }, { type: 'number' }],
    },
  })
  values?: Record<string, string | number>
}

export class OrganizationDashboardResponseDto implements OrganizationDashboard {
  @ApiProperty()
  organization!: string

  @ApiProperty({ type: DashboardPeriodDto })
  period!: DashboardPeriodDto

  @ApiProperty({ type: DashboardProfileDto })
  profile!: DashboardProfileDto

  @ApiProperty()
  reviewStudentCount!: number

  @ApiProperty()
  provisional!: boolean

  @ApiProperty({ type: [DashboardCourseDto] })
  courses!: DashboardCourseDto[]

  @ApiProperty({ type: [ReviewStudentDto] })
  students!: ReviewStudentDto[]

  @ApiProperty({ type: [DashboardPendingDto] })
  pending!: DashboardPendingDto[]

  @ApiProperty({ type: [QualityNoteDto] })
  quality!: QualityNoteDto[]
}
