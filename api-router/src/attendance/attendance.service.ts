import { Inject, Injectable, Optional } from '@nestjs/common'
import type { ClassStudent, Result, Sdk } from 'atempo-sdk'
import { notFound } from '../contract/contract-exception'
import type {
  AttendanceCorrectionDto,
  AttendanceRecordDto,
  CheckInCodeDto,
  CourseStudentDto,
  NoticeDto,
  SessionDto,
  StudentAttendanceDto,
  SubmitNoticeRequestDto,
} from './dto'
import { attendanceScopeUnavailable } from './demo-attendance.guard'
import { mapAttendanceError } from './map-attendance-error'
import { MOCK_ATTENDANCE_SDK, MOCK_ROSTER } from './mock-roster.token'
import {
  sampleCourse,
  sampleDay,
  sampleSession,
  sampleTeacherEmail,
  sampleTeacherId,
} from './class-template'

function unwrapAttendance<T>(result: Result<T>): T {
  if (result.ok) {
    return result.value
  }
  throw mapAttendanceError(result.error)
}

const sampleNoticeClass = {
  id: sampleCourse.id,
  courseName: sampleCourse.name,
  startsAt: sampleCourse.startsAt,
  endsAt: sampleCourse.endsAt,
  teacherEmail: sampleTeacherEmail,
}

@Injectable()
export class AttendanceService {
  constructor(
    @Optional()
    @Inject(MOCK_ROSTER)
    private readonly mockRoster?: CourseStudentDto[],
    @Optional()
    @Inject(MOCK_ATTENDANCE_SDK)
    private readonly demoSdk?: Sdk,
  ) {}

  private get attendanceSdk(): Sdk {
    if (!this.demoSdk) throw attendanceScopeUnavailable()
    return this.demoSdk
  }

  private sampleRoster(): ClassStudent[] {
    if (!this.mockRoster) throw attendanceScopeUnavailable()
    return this.mockRoster.map((student) => ({ ...student }))
  }

  async listSessions(date: string): Promise<SessionDto[]> {
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.listSessions({
        sessionId: sampleSession(date).id,
        dailySession: sampleSession(sampleDay()),
      }),
    )
  }

  async getSession(sessionId: string): Promise<SessionDto> {
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.getSession({
        sessionId,
        dailySession: sampleSession(sampleDay()),
      }),
    )
  }

  async listAttendances(sessionId: string): Promise<AttendanceRecordDto[]> {
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.listAttendances({
        sessionId,
        dailySession: sampleSession(sampleDay()),
        students: this.sampleRoster(),
      }),
    )
  }

  async listStudentAttendances(email: string): Promise<StudentAttendanceDto[]> {
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.listStudentAttendances({
        email,
        students: this.sampleRoster(),
      }),
    )
  }

  async openSession(sessionId: string): Promise<SessionDto> {
    const now = Date.now()
    const today = sampleDay(now)
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.openSession({
        sessionId,
        dailySession: sampleSession(today),
        today,
        students: this.sampleRoster(),
        now,
      }),
    )
  }

  async closeSession(sessionId: string): Promise<SessionDto> {
    const now = Date.now()
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.closeSession({
        sessionId,
        dailySession: sampleSession(sampleDay(now)),
        closedAt: new Date(now).toISOString(),
      }),
    )
  }

  async checkInCode(sessionId: string): Promise<CheckInCodeDto> {
    const now = Date.now()
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.checkInCode({
        sessionId,
        dailySession: sampleSession(sampleDay(now)),
        now,
      }),
    )
  }

  async checkIn(
    email: string,
    code: string,
    attemptId?: string,
  ): Promise<{
    record: AttendanceRecordDto
    created: boolean
    sessionId: string
    sessionDate: string
  }> {
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.checkIn({
        email,
        code,
        attemptId,
        students: this.sampleRoster(),
        now: Date.now(),
      }),
    )
  }

  async getCheckInReceipt(
    email: string,
    attemptId: string,
    sessionId?: string,
  ) {
    const receipt = unwrapAttendance(
      await this.attendanceSdk.teacherSessions.getCheckInReceipt({
        email,
        attemptId,
        sessionId,
        students: this.sampleRoster(),
      }),
    )
    if (receipt === null) {
      throw notFound(
        'CHECK_IN_RECEIPT_NOT_FOUND',
        'No hay recibo para este intento.',
      )
    }
    return receipt
  }

  async correctAttendance(
    sessionId: string,
    studentId: string,
    correctionDto: AttendanceCorrectionDto,
  ): Promise<AttendanceRecordDto> {
    const now = Date.now()
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.correctAttendance({
        sessionId,
        dailySession: sampleSession(sampleDay(now)),
        studentId,
        students: this.sampleRoster(),
        correction: {
          status: correctionDto.status,
          checkedInAt: correctionDto.checkedInAt,
          reason: correctionDto.reason ?? undefined,
        },
        correctedBy: sampleTeacherId,
        correctedAt: new Date(now).toISOString(),
      }),
    )
  }

  async listCourseStudents(courseId: string): Promise<CourseStudentDto[]> {
    this.requireSampleCourse(courseId)
    return this.sampleRoster()
  }

  async submitNotice(
    email: string,
    submission: SubmitNoticeRequestDto,
  ): Promise<{ notice: NoticeDto; created: boolean }> {
    const now = Date.now()
    return unwrapAttendance(
      await this.attendanceSdk.submitNotice({
        email,
        students: this.sampleRoster(),
        course: sampleNoticeClass,
        submission,
        today: sampleDay(now),
        createdAt: new Date(now).toISOString(),
      }),
    )
  }

  async listStudentNotices(email: string): Promise<NoticeDto[]> {
    return unwrapAttendance(
      await this.attendanceSdk.listStudentNotices({
        email,
        students: this.sampleRoster(),
        course: sampleNoticeClass,
      }),
    )
  }

  async listCourseNotices(
    email: string,
    courseId: string,
  ): Promise<NoticeDto[]> {
    this.requireSampleCourse(courseId)
    return unwrapAttendance(
      await this.attendanceSdk.listCourseNotices({
        email,
        students: this.sampleRoster(),
        course: sampleNoticeClass,
      }),
    )
  }

  private requireSampleCourse(courseId: string): void {
    if (courseId !== sampleCourse.id) {
      throw notFound('COURSE_NOT_FOUND', 'El curso no existe.')
    }
  }
}
