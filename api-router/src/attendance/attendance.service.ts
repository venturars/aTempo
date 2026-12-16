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
import { mapAttendanceError } from './map-attendance-error'
import { MOCK_ROSTER } from './mock-roster.token'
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
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
    @Optional()
    @Inject(MOCK_ROSTER)
    private readonly mockRoster?: ClassStudent[],
  ) {}

  get usesMockRoster(): boolean {
    return this.mockRoster !== undefined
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
    if (!/^session-\d{4}-\d{2}-\d{2}$/.test(sessionId)) {
      throw notFound('SESSION_NOT_FOUND', 'La sesión no existe.')
    }
  }

  // Los avisos conservan su propio recorrido y roster.
  private async roster(): Promise<ClassStudent[]> {
    if (this.mockRoster) {
      return this.mockRoster.map((student) => ({ ...student }))
    }
    const people = unwrapAttendance(
      await this.sdk.listRosterStudents(undefined),
    )
    return people.map((person) => ({
      studentId: person.id,
      name: `${person.firstName} ${person.lastName}`,
      email: person.email,
    }))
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
      await this.sdk.teacherSessions.listSessions({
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
      await this.sdk.teacherSessions.getSession({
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
      await this.sdk.teacherSessions.listAttendances({
        sessionId,
        dailySession: sampleSession(sampleDay()),
        students: await this.roster(),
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
      await this.sdk.teacherSessions.listStudentAttendances({
        email,
        students: await this.roster(),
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
      await this.sdk.teacherSessions.openSession({
        sessionId,
        dailySession: sampleSession(today),
        today,
        students: await this.roster(),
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
      await this.sdk.teacherSessions.closeSession({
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
      await this.sdk.teacherSessions.checkInCode({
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
        }),
      )
    }
    return unwrapAttendance(
      await this.sdk.teacherSessions.checkIn({
        courseId: sampleCourse.id,
        email,
        code,
        attemptId,
        students: await this.roster(),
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
        ? await this.sdk.teacherSessions.getCheckInReceipt({
            email,
            attemptId,
            sessionId,
            students: await this.roster(),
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
      await this.sdk.teacherSessions.correctAttendance({
        sessionId,
        dailySession: sampleSession(sampleDay(now)),
        studentId,
        students: await this.roster(),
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
    return this.roster()
  }

  async submitNotice(
    email: string,
    submission: SubmitNoticeRequestDto,
  ): Promise<{ notice: NoticeDto; created: boolean }> {
    const now = Date.now()
    return unwrapAttendance(
      await this.sdk.submitNotice({
        email,
        students: await this.roster(),
        course: sampleNoticeClass,
        submission,
        today: sampleDay(now),
        createdAt: new Date(now).toISOString(),
      }),
    )
  }

  async listStudentNotices(email: string): Promise<NoticeDto[]> {
    return unwrapAttendance(
      await this.sdk.listStudentNotices({
        email,
        students: await this.roster(),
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
      await this.sdk.listCourseNotices({
        email,
        students: await this.roster(),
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
