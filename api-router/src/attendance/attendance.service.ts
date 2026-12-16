import { Inject, Injectable, Optional } from '@nestjs/common'
import type { ClassStudent, Person, Result, Sdk } from 'atempo-sdk'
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

function toClassStudent(person: Person): ClassStudent {
  return {
    studentId: person.id,
    name: `${person.firstName} ${person.lastName}`,
    email: person.email,
  }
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
    @Optional()
    @Inject(MOCK_ATTENDANCE_SDK)
    private readonly demoSdk?: Sdk,
  ) {}

  private get attendanceSdk(): Sdk {
    return this.demoSdk ?? this.sdk
  }

  private async samplePanelRoster(): Promise<ClassStudent[]> {
    if (this.sdk.usesPersistentDirectory) {
      throw new ContractException(
        403,
        'Forbidden',
        'FORBIDDEN',
        'La lista de la clase de ejemplo solo está disponible en modo demo.',
      )
    }
    if (this.mockRoster) {
      return this.mockRoster.map((student) => ({ ...student }))
    }
    return unwrapAttendance(await this.sdk.listRosterStudents(undefined)).map(
      toClassStudent,
    )
  }

  private async activeStudentRoster(): Promise<ClassStudent[]> {
    if (this.mockRoster && !this.sdk.usesPersistentDirectory) {
      return this.mockRoster.map((student) => ({ ...student }))
    }
    const activeStudents = unwrapAttendance(
      await this.sdk.listRosterStudents(undefined),
    ).filter((person) => person.invitationStatus === 'active')
    if (!this.mockRoster) {
      return activeStudents.map(toClassStudent)
    }
    const activeEmails = new Set(
      activeStudents.map((person) => this.sdk.normalizeEmail(person.email)),
    )
    return this.mockRoster
      .filter((student) =>
        activeEmails.has(this.sdk.normalizeEmail(student.email)),
      )
      .map((student) => ({ ...student }))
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
        students: await this.samplePanelRoster(),
      }),
    )
  }

  async listStudentAttendances(email: string): Promise<StudentAttendanceDto[]> {
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.listStudentAttendances({
        email,
        students: await this.activeStudentRoster(),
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
        students: await this.samplePanelRoster(),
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
        students: await this.activeStudentRoster(),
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
        students: await this.activeStudentRoster(),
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
        students: await this.samplePanelRoster(),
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
    return this.samplePanelRoster()
  }

  async submitNotice(
    email: string,
    submission: SubmitNoticeRequestDto,
  ): Promise<{ notice: NoticeDto; created: boolean }> {
    const now = Date.now()
    return unwrapAttendance(
      await this.attendanceSdk.submitNotice({
        email,
        students: await this.activeStudentRoster(),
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
        students: await this.activeStudentRoster(),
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
        students: await this.samplePanelRoster(),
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
