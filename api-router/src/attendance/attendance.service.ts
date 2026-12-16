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
    private readonly mockRoster?: CourseStudentDto[],
    @Optional()
    @Inject(MOCK_ATTENDANCE_SDK)
    private readonly demoSdk?: Sdk,
  ) {}

  private get attendanceSdk(): Sdk {
    if (this.sdk.usesPersistentDirectory === true) return this.sdk
    if (this.sdk.usesPersistentDirectory !== false)
      throw attendanceScopeUnavailable()
    if (!this.demoSdk) throw attendanceScopeUnavailable()
    return this.demoSdk
  }

  private sampleRoster(): ClassStudent[] {
    if (!this.mockRoster) throw attendanceScopeUnavailable()
    return this.mockRoster.map((student) => ({ ...student }))
  }

  private async teacherContext(sessionId: string, actorEmail: string) {
    if (this.sdk.usesPersistentDirectory === false) {
      return {
        session: sampleSession(sampleDay()),
        students: this.sampleRoster(),
      }
    }
    const contexts = unwrapAttendance(
      await this.sdk.getTeacherAttendanceContexts({ actorEmail, sessionId }),
    )
    const context = contexts[0]
    if (!context || contexts.length !== 1) {
      throw notFound('SESSION_NOT_FOUND', 'La sesión no existe.')
    }
    return context
  }

  async listSessions(date: string, actorEmail: string): Promise<SessionDto[]> {
    if (this.sdk.usesPersistentDirectory) {
      const contexts = unwrapAttendance(
        await this.sdk.getTeacherAttendanceContexts({ actorEmail, date }),
      )
      const sessions = await Promise.all(
        contexts.map(async ({ session }) =>
          unwrapAttendance(
            await this.sdk.teacherSessions.getSession({
              sessionId: session.id,
              dailySession: session,
            }),
          ),
        ),
      )
      return sessions
    }
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.listSessions({
        sessionId: sampleSession(date).id,
        dailySession: sampleSession(sampleDay()),
      }),
    )
  }

  async getSession(sessionId: string, actorEmail: string): Promise<SessionDto> {
    const { session } = await this.teacherContext(sessionId, actorEmail)
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.getSession({
        sessionId,
        dailySession: session,
      }),
    )
  }

  async listAttendances(
    sessionId: string,
    actorEmail: string,
  ): Promise<AttendanceRecordDto[]> {
    const { session, students } = await this.teacherContext(
      sessionId,
      actorEmail,
    )
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.listAttendances({
        sessionId,
        dailySession: session,
        students,
      }),
    )
  }

  async listStudentAttendances(email: string): Promise<StudentAttendanceDto[]> {
    if (this.sdk.usesPersistentDirectory === true) {
      const contexts = unwrapAttendance(
        await this.sdk.listStudentPlannedSessions({ actorEmail: email }),
      )
      if (contexts.length === 0) return []
      const records = unwrapAttendance(
        await this.sdk.teacherSessions.listStudentAttendances({
          email,
          students: [contexts[0].student],
        }),
      )
      const sessionIds = new Set(contexts.map(({ session }) => session.id))
      return records.filter(({ sessionId }) => sessionIds.has(sessionId))
    }
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.listStudentAttendances({
        email,
        students: this.sampleRoster(),
      }),
    )
  }

  async openSession(
    sessionId: string,
    actorEmail: string,
  ): Promise<SessionDto> {
    const now = Date.now()
    const today = this.sdk.usesPersistentDirectory
      ? madridDay(now)
      : sampleDay(now)
    const { session, students } = await this.teacherContext(
      sessionId,
      actorEmail,
    )
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.openSession({
        sessionId,
        dailySession: session,
        today,
        students,
        now,
      }),
    )
  }

  async closeSession(
    sessionId: string,
    actorEmail: string,
  ): Promise<SessionDto> {
    const now = Date.now()
    const { session } = await this.teacherContext(sessionId, actorEmail)
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.closeSession({
        sessionId,
        dailySession: session,
        closedAt: new Date(now).toISOString(),
      }),
    )
  }

  async checkInCode(
    sessionId: string,
    actorEmail: string,
  ): Promise<CheckInCodeDto> {
    const now = Date.now()
    const { session } = await this.teacherContext(sessionId, actorEmail)
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.checkInCode({
        sessionId,
        dailySession: session,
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
    if (this.sdk.usesPersistentDirectory) {
      const candidates = unwrapAttendance(
        await this.sdk.listStudentPlannedSessions({
          actorEmail: email,
          date: madridDay(Date.now()),
        }),
      )
      const open = unwrapAttendance(
        await this.sdk.teacherSessions.findOpenSessions(
          candidates.map(({ session }) => session.id),
        ),
      )
      if (open.length !== 1) {
        throw new ContractException(
          403,
          'Forbidden',
          'STUDENT_NOT_ENROLLED',
          'No hay una única sesión abierta para este alumno.',
        )
      }
      const selected = candidates.find(
        ({ session, course }) =>
          session.id === open[0].id && course.id === open[0].courseId,
      )
      if (!selected) {
        throw new ContractException(
          403,
          'Forbidden',
          'STUDENT_NOT_ENROLLED',
          'El alumno no está matriculado en esta sesión.',
        )
      }
      return unwrapAttendance(
        await this.sdk.teacherSessions.checkIn({
          email,
          code,
          attemptId,
          students: [selected.student],
          sessionId: selected.session.id,
          courseId: selected.course.id,
          authorizeSession: async (current) => {
            const refreshed = await this.sdk.listStudentPlannedSessions({
              actorEmail: email,
              date: selected.session.date,
            })
            if (!refreshed.ok) return refreshed
            return {
              ok: true,
              value: refreshed.value.some(
                ({ session, student, course }) =>
                  session.id === current.id &&
                  course.id === current.courseId &&
                  student.studentId === selected.student.studentId,
              ),
            }
          },
          now: Date.now(),
        }),
      )
    }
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
    if (this.sdk.usesPersistentDirectory === true) {
      const contexts = unwrapAttendance(
        await this.sdk.listStudentPlannedSessions({ actorEmail: email }),
      )
      const student = contexts[0]?.student
      if (!student)
        throw notFound(
          'CHECK_IN_RECEIPT_NOT_FOUND',
          'No hay recibo para este intento.',
        )
      if (
        sessionId !== undefined &&
        !contexts.some(({ session }) => session.id === sessionId)
      )
        throw notFound(
          'CHECK_IN_RECEIPT_NOT_FOUND',
          'No hay recibo para este intento.',
        )
      const found = unwrapAttendance(
        await this.sdk.teacherSessions.getCheckInReceipt({
          email,
          attemptId,
          sessionId,
          students: [student],
        }),
      )
      if (
        !found ||
        !contexts.some(({ session }) => session.id === found.sessionId)
      ) {
        throw notFound(
          'CHECK_IN_RECEIPT_NOT_FOUND',
          'No hay recibo para este intento.',
        )
      }
      return found
    }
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
    actorEmail: string,
  ): Promise<AttendanceRecordDto> {
    const now = Date.now()
    const { session, students } = await this.teacherContext(
      sessionId,
      actorEmail,
    )
    return unwrapAttendance(
      await this.attendanceSdk.teacherSessions.correctAttendance({
        sessionId,
        dailySession: session,
        studentId,
        students,
        correction: {
          status: correctionDto.status,
          checkedInAt: correctionDto.checkedInAt,
          reason: correctionDto.reason ?? undefined,
        },
        correctedBy: this.sdk.usesPersistentDirectory
          ? actorEmail
          : sampleTeacherId,
        correctedAt: new Date(now).toISOString(),
      }),
    )
  }

  async listCourseStudents(
    courseId: string,
    actorEmail: string,
  ): Promise<CourseStudentDto[]> {
    if (this.sdk.usesPersistentDirectory) {
      const context = unwrapAttendance(
        await this.sdk.getTeacherCourseContext({ actorEmail, courseId }),
      )
      if (!context) throw notFound('COURSE_NOT_FOUND', 'El curso no existe.')
      return context.students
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
      const contexts = unwrapAttendance(
        await this.sdk.listStudentPlannedSessions({ actorEmail: email }),
      )
      if (contexts.length === 0) return []
      const courses = contexts.map(({ course }) => course)
      const notices = unwrapAttendance(
        await this.sdk.listStudentNotices({
          email,
          students: [contexts[0].student],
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
