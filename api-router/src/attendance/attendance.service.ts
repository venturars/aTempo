import { Inject, Injectable, Optional } from '@nestjs/common'
import type { ClassStudent, Result, Sdk } from 'atempo-sdk'
import { notFound } from '../contract/contract-exception'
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
    private readonly mockRoster?: CourseStudentDto[],
  ) {}

  // El roster es el alumnado del directorio persistente; con el mock activo, la lista de ejemplo.
  private async roster(activeOnly = false): Promise<ClassStudent[]> {
    if (this.mockRoster) {
      if (!activeOnly || !this.sdk.usesPersistentDirectory) {
        return this.mockRoster.map((student) => ({ ...student }))
      }
      const people = unwrapAttendance(
        await this.sdk.listRosterStudents(undefined),
      )
      const activeEmails = new Set(
        people
          .filter((person) => person.invitationStatus === 'active')
          .map((person) => this.sdk.normalizeEmail(person.email)),
      )
      return this.mockRoster
        .filter((student) =>
          activeEmails.has(this.sdk.normalizeEmail(student.email)),
        )
        .map((student) => ({ ...student }))
    }
    const people = unwrapAttendance(
      await this.sdk.listRosterStudents(undefined),
    )
    return people
      .filter((person) => !activeOnly || person.invitationStatus === 'active')
      .map((person) => ({
        studentId: person.id,
        name: `${person.firstName} ${person.lastName}`,
        email: person.email,
      }))
  }

  async listSessions(date: string): Promise<SessionDto[]> {
    return unwrapAttendance(
      await this.sdk.teacherSessions.listSessions({
        sessionId: sampleSession(date).id,
        dailySession: sampleSession(sampleDay()),
      }),
    )
  }

  async getSession(sessionId: string): Promise<SessionDto> {
    return unwrapAttendance(
      await this.sdk.teacherSessions.getSession({
        sessionId,
        dailySession: sampleSession(sampleDay()),
      }),
    )
  }

  async listAttendances(sessionId: string): Promise<AttendanceRecordDto[]> {
    return unwrapAttendance(
      await this.sdk.teacherSessions.listAttendances({
        sessionId,
        dailySession: sampleSession(sampleDay()),
        students: await this.roster(),
      }),
    )
  }

  async listStudentAttendances(email: string): Promise<StudentAttendanceDto[]> {
    return unwrapAttendance(
      await this.sdk.teacherSessions.listStudentAttendances({
        email,
        students: await this.roster(true),
      }),
    )
  }

  async openSession(sessionId: string): Promise<SessionDto> {
    const now = Date.now()
    const today = sampleDay(now)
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

  async closeSession(sessionId: string): Promise<SessionDto> {
    const now = Date.now()
    return unwrapAttendance(
      await this.sdk.teacherSessions.closeSession({
        sessionId,
        dailySession: sampleSession(sampleDay(now)),
        closedAt: new Date(now).toISOString(),
      }),
    )
  }

  async checkInCode(sessionId: string): Promise<CheckInCodeDto> {
    const now = Date.now()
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
  ): Promise<{
    record: AttendanceRecordDto
    created: boolean
    sessionId: string
    sessionDate: string
  }> {
    return unwrapAttendance(
      await this.sdk.teacherSessions.checkIn({
        email,
        code,
        attemptId,
        students: await this.roster(true),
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
      await this.sdk.teacherSessions.getCheckInReceipt({
        email,
        attemptId,
        sessionId,
        students: await this.roster(true),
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
      await this.sdk.teacherSessions.correctAttendance({
        sessionId,
        dailySession: sampleSession(sampleDay(now)),
        studentId,
        students: await this.roster(),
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
        students: await this.roster(true),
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
        students: await this.roster(true),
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
