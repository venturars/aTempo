import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import {
  IsEmail,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  ValidateIf,
} from 'class-validator'

export const sessionStates = ['scheduled', 'open', 'closed', 'cancelled']
export const attendanceStatuses = ['pending', 'present', 'late', 'absent']
export const correctedStatuses = ['present', 'late', 'absent']

export type SessionState = 'scheduled' | 'open' | 'closed' | 'cancelled'
export type AttendanceStatus = 'pending' | 'present' | 'late' | 'absent'
export type CorrectedStatus = 'present' | 'late' | 'absent'

export class SessionDto {
  @ApiProperty({ example: 'session-2026-11-23' })
  id!: string

  @ApiProperty({ example: 'course-ai-engineering' })
  courseId!: string

  @ApiProperty({ example: 'AI Engineering' })
  courseName!: string

  @ApiProperty({ example: '2026-11-23T09:00:00+01:00' })
  startsAt!: string

  @ApiProperty({ example: '2026-11-23T18:00:00+01:00' })
  endsAt!: string

  @ApiProperty({ example: 'Aula 3' })
  room!: string

  @ApiProperty({ enum: sessionStates })
  state!: SessionState

  @ApiProperty({ example: 10 })
  lateMinutes!: number
}

export class AttendanceRecordDto {
  @ApiProperty({ example: 'student-victor-chang' })
  studentId!: string

  @ApiProperty({ example: 'Victor Chang' })
  name!: string

  @ApiProperty({ enum: attendanceStatuses })
  status!: AttendanceStatus

  @ApiProperty({ type: String, nullable: true })
  checkedInAt!: string | null

  @ApiProperty({ type: String, nullable: true })
  updatedBy!: string | null

  @ApiProperty({ type: String, nullable: true })
  updatedAt!: string | null

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null
}

export class StudentAttendanceDto {
  @ApiProperty({ example: 'session-2026-11-23' })
  sessionId!: string

  @ApiProperty({ format: 'date', example: '2026-11-23' })
  date!: string

  @ApiProperty({ type: String, nullable: true })
  checkedInAt!: string | null

  @ApiProperty({ enum: correctedStatuses })
  status!: CorrectedStatus
}

export class CourseStudentDto {
  @ApiProperty({ example: 'student-victor-chang' })
  studentId!: string

  @ApiProperty({ example: 'Victor Chang' })
  name!: string

  @ApiProperty({ example: 'victor-chang@atempo.test' })
  email!: string
}

export class CheckInCodeDto {
  @ApiProperty({ example: '482913' })
  code!: string

  @ApiProperty({ example: '2026-11-23T08:00:30.000Z' })
  expiresAt!: string
}

export class CheckInRequestDto {
  @ApiProperty({
    example: '482913',
    description: 'Las 6 cifras del QR de la clase',
  })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'El código tiene 6 cifras.' })
  code!: string

  @ApiPropertyOptional({
    example: 'ada.lopez@clase.test',
    description: 'Correo verificado de la sesión web desde la que se ficha',
  })
  @ValidateIf(
    (body: CheckInRequestDto, email: unknown) =>
      body.attempt_id !== undefined || email !== undefined,
  )
  @IsEmail()
  expected_email?: string

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_body, attempt: unknown) => attempt !== undefined)
  @IsUUID('4')
  attempt_id?: string
}

export class CheckInReceiptRequestDto {
  @ApiProperty()
  @IsEmail()
  expected_email!: string

  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  attempt_id!: string

  @ApiPropertyOptional({
    description: 'Si se conoce, exigir esta sesión de clase',
  })
  @ValidateIf((_body, id: unknown) => id !== undefined)
  @IsString()
  session_id?: string
}

export class CheckInReceiptDto {
  @ApiProperty({ enum: ['present', 'late'] })
  status!: 'present' | 'late'

  @ApiProperty()
  checkedInAt!: string

  @ApiProperty()
  updatedAt!: string
}

export class SessionsQueryDto {
  @ApiProperty({ example: '2026-11-23' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'La fecha tiene que ser AAAA-MM-DD.',
  })
  date!: string
}

export class AttendanceCorrectionDto {
  @ApiProperty({ enum: correctedStatuses })
  @IsIn(correctedStatuses, {
    message: 'La marca tiene que ser present, late o absent.',
  })
  status!: CorrectedStatus

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Llegó con el autobús de las 09:00.',
  })
  @IsOptional()
  @IsString({ message: 'El motivo tiene que ser texto.' })
  reason?: string | null

  @ApiPropertyOptional({ example: '2026-11-23T09:20:00+01:00' })
  @IsOptional()
  @IsISO8601({}, { message: 'La hora de entrada tiene que ser ISO 8601.' })
  checkedInAt?: string | null
}
