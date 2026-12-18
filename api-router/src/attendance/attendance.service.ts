import { Inject, Injectable, Optional } from '@nestjs/common'
import type { ClassStudent, Result, Sdk } from 'atempo-sdk'
import { ContractException, notFound } from '../contract/contract-exception'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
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

const madridDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Madrid',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

function madridDay(now: number): string {
  const parts = madridDate.formatToParts(now)
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value
  return `${part('year')}-${part('month')}-${part('day')}`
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
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
    @Optional()
    @Inject(MOCK_ROSTER)
    private readonly mockRoster?: ClassStudent[],
    @Optional()
    @Inject(MOCK_ATTENDANCE_SDK)
    private readonly demoSdk?: Sdk,
  ) {}

  private get attendanceSdk(): Sdk {
    if (this.sdk.usesPersistentDirectory === true) return this.sdk
    if (this.sdk.usesPersistentDirectory !== false || !this.demoSdk)
      throw attendanceScopeUnavailable()
    return this.demoSdk
  }

  private sampleRoster(): ClassStudent[] {
    if (!this.mockRoster) throw attendanceScopeUnavailable()
    return this.mockRoster.map((student) => ({ ...student }))
  }

  get usesMockRoster(): boolean {
    return (
      this.sdk.usesPersistentDirectory === false &&
      this.mockRoster !== undefined
    )
  }

  private actorEmail(actorEmail: string | undefined): string {
    if (actorEmail !== undefined) return actorEmail
    throw new ContractException(
      401,
      'Unauthorized',
      'UNAUTHENTICATED',
      'La sesión no es válida o ha caducado.',
    )
  }

  private requireSampleSession(sessionId: string): void {
    if (!/^session-\d{4}-\d{2}-\d{2}$/.test(sessionId))
      throw notFound('SESSION_NOT_FOUND', 'La sesión no existe.')
  }

  async listSessions(date?: string, email?: string): Promise<SessionDto[]> {
    if (!this.usesMockRoster) {
      return unwrapAttendance(
        await this.sdk.plannedAttendance.listSessions({
          date,
          actorEmail: this.actorEmail(email),
        }),
      )
    }
    date ??= sampleDay()
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.listSessions({
        sessionId: sampleSession(date).id,
        dailySession: sampleSession(sampleDay()),
      }),
    )
  }

  async getSession(sessionId: string, email?: string): Promise<SessionDto> {
    if (!this.usesMockRoster) {
      return unwrapAttendance(
        await this.sdk.plannedAttendance.getSession({
          sessionId,
          actorEmail: this.actorEmail(email),
        }),
      )
    }
    this.requireSampleSession(sessionId)
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.getSession({
        sessionId,
        dailySession: sampleSession(sampleDay()),
      }),
    )
  }

  async listAttendances(
    sessionId: string,
    email?: string,
  ): Promise<AttendanceRecordDto[]> {
    if (!this.usesMockRoster) {
      return unwrapAttendance(
        await this.sdk.plannedAttendance.listAttendances({
          sessionId,
          actorEmail: this.actorEmail(email),
        }),
      )
    }
    this.requireSampleSession(sessionId)
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.listAttendances({
        sessionId,
        dailySession: sampleSession(sampleDay()),
        students: this.sampleRoster(),
      }),
    )
  }

  async listStudentAttendances(email: string): Promise<StudentAttendanceDto[]> {
    if (!this.usesMockRoster) {
      return unwrapAttendance(
        await this.sdk.plannedAttendance.listStudentAttendances({
          actorEmail: email,
        }),
      )
    }
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.listStudentAttendances({
        email,
        students: this.sampleRoster(),
      }),
    )
  }

  async openSession(sessionId: string, email?: string): Promise<SessionDto> {
    if (!this.usesMockRoster) {
      return unwrapAttendance(
        await this.sdk.plannedAttendance.openSession({
          sessionId,
          actorEmail: this.actorEmail(email),
        }),
      )
    }
    const now = Date.now()
    const today = sampleDay(now)
    this.requireSampleSession(sessionId)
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

  async closeSession(sessionId: string, email?: string): Promise<SessionDto> {
    if (!this.usesMockRoster) {
      return unwrapAttendance(
        await this.sdk.plannedAttendance.closeSession({
          sessionId,
          actorEmail: this.actorEmail(email),
        }),
      )
    }
    const now = Date.now()
    this.requireSampleSession(sessionId)
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.closeSession({
        sessionId,
        dailySession: sampleSession(sampleDay(now)),
        closedAt: new Date(now).toISOString(),
      }),
    )
  }

  async checkInCode(
    sessionId: string,
    email?: string,
  ): Promise<CheckInCodeDto> {
    if (!this.usesMockRoster) {
      return unwrapAttendance(
        await this.sdk.plannedAttendance.checkInCode({
          sessionId,
          actorEmail: this.actorEmail(email),
        }),
      )
    }
    const now = Date.now()
    this.requireSampleSession(sessionId)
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
    sessionId?: string,
    method?: 'manual' | 'qr',
  ): Promise<{
    record: AttendanceRecordDto
    created: boolean
    sessionId: string
    sessionDate: string
  }> {
    if (!this.usesMockRoster) {
      return unwrapAttendance(
        await this.sdk.plannedAttendance.checkIn({
          actorEmail: email,
          code,
          attemptId,
          sessionId,
          method,
        }),
      )
    }
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.checkIn({
        courseId: sampleCourse.id,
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
      this.usesMockRoster
        ? await this.attendanceSdk.teacherSessions.getCheckInReceipt({
            email,
            attemptId,
            sessionId,
            students: this.sampleRoster(),
          })
        : await this.sdk.plannedAttendance.getCheckInReceipt({
            actorEmail: email,
            attemptId,
            sessionId,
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
    email?: string,
  ): Promise<AttendanceRecordDto> {
    const correction = {
      status: correctionDto.status,
      checkedInAt: correctionDto.checkedInAt,
      reason: correctionDto.reason ?? undefined,
    }
    unwrapAttendance(this.sdk.validateAttendanceCorrection(correction))
    if (!this.usesMockRoster) {
      return unwrapAttendance(
        await this.sdk.plannedAttendance.correctAttendance({
          sessionId,
          studentId,
          correction,
          actorEmail: this.actorEmail(email),
        }),
      )
    }
    const now = Date.now()
    this.requireSampleSession(sessionId)
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.correctAttendance({
        sessionId,
        dailySession: sampleSession(sampleDay()),
        studentId,
        students: this.sampleRoster(),
        correction,
        correctedBy: sampleTeacherId,
        correctedAt: new Date(now).toISOString(),
      }),
    )
  }

  async listCourseStudents(
    courseId: string,
    email?: string,
  ): Promise<CourseStudentDto[]> {
    if (!this.usesMockRoster) {
      return unwrapAttendance(
        await this.sdk.plannedAttendance.listCourseStudents({
          courseId,
          actorEmail: this.actorEmail(email),
        }),
      )
    }
    this.requireSampleCourse(courseId)
    return this.sampleRoster()
  }

  async submitNotice(
    email: string,
    submission: SubmitNoticeRequestDto,
  ): Promise<{ notice: NoticeDto; created: boolean }> {
    const now = Date.now()
    if (this.sdk.usesPersistentDirectory) {
      const candidates = unwrapAttendance(
        await this.sdk.listStudentPlannedSessions({
          actorEmail: email,
          date: submission.date,
        }),
      )
      if (candidates.length !== 1) {
        throw new ContractException(
          403,
          'Forbidden',
          'STUDENT_NOT_ENROLLED',
          'No hay una única clase para este alumno en la fecha indicada.',
        )
      }
      const { student, course } = candidates[0]
      return unwrapAttendance(
        await this.sdk.submitNotice({
          email,
          students: [student],
          course,
          submission,
          today: madridDay(now),
          createdAt: new Date(now).toISOString(),
        }),
      )
    }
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
    if (this.sdk.usesPersistentDirectory === true) {
      const { courses, student } = unwrapAttendance(
        await this.sdk.listStudentCourses({ actorEmail: email }),
      )
      if (courses.length === 0) return []
      const notices = unwrapAttendance(
        await this.sdk.listStudentNotices({
          email,
          students: [student],
          course: courses[0],
          courses,
        }),
      )
      const courseIds = new Set(courses.map(({ id }) => id))
      return notices.filter(({ courseId }) => courseIds.has(courseId))
    }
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
    if (this.sdk.usesPersistentDirectory) {
      const context = unwrapAttendance(
        await this.sdk.getTeacherCourseContext({ actorEmail: email, courseId }),
      )
      if (!context) throw notFound('COURSE_NOT_FOUND', 'El curso no existe.')
      return unwrapAttendance(
        await this.sdk.listCourseNotices({ email, ...context }),
      )
    }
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
