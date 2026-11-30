import { Injectable } from '@nestjs/common'
import {
  ContractException,
  conflict,
  notFound,
  validationFailed,
} from '../contract/contract-exception'
import type {
  AttendanceCorrectionDto,
  AttendanceRecordDto,
  CheckInCodeDto,
  CourseStudentDto,
  SessionDto,
} from './dto'
import {
  codeForPeriod,
  codePeriodMilliseconds,
  codePeriodOf,
  dayOf,
  sampleDay,
  sampleSession,
  sampleStudents,
  sampleTeacherId,
} from './sample-data'

function pendingRecord(student: CourseStudentDto): AttendanceRecordDto {
  return {
    studentId: student.studentId,
    name: student.name,
    status: 'pending',
    checkedInAt: null,
    updatedBy: null,
    updatedAt: null,
    reason: null,
  }
}

@Injectable()
export class MockApiService {
  private readonly sessions: SessionDto[] = []
  private readonly students = sampleStudents()
  private readonly records: Record<
    string,
    Record<string, AttendanceRecordDto>
  > = {}
  private readonly openedAt: Record<string, number> = {}

  private today(): string {
    const day = sampleDay()
    if (!this.sessions.some((session) => dayOf(session.startsAt) === day)) {
      this.sessions.push(sampleSession(day))
    }
    return day
  }

  private findSession(sessionId: string): SessionDto {
    this.today()
    const session = this.sessions.find((item) => item.id === sessionId)
    if (session === undefined) {
      throw notFound('SESSION_NOT_FOUND', 'La sesión no existe.')
    }
    return session
  }

  private findStudent(studentId: string): CourseStudentDto {
    const student = this.students.find((item) => item.studentId === studentId)
    if (student === undefined) {
      throw notFound('STUDENT_NOT_ENROLLED', 'El alumno no está matriculado.')
    }
    return student
  }

  private recordsOf(sessionId: string): Record<string, AttendanceRecordDto> {
    return this.records[sessionId] ?? {}
  }

  listSessions(date: string): SessionDto[] {
    this.today()
    return this.sessions
      .filter((session) => dayOf(session.startsAt) === date)
      .map((session) => ({ ...session }))
  }

  getSession(sessionId: string): SessionDto {
    return { ...this.findSession(sessionId) }
  }

  listAttendances(sessionId: string): AttendanceRecordDto[] {
    this.findSession(sessionId)
    const records = this.recordsOf(sessionId)
    return this.students.map((student) => ({
      ...(records[student.studentId] ?? pendingRecord(student)),
    }))
  }

  openSession(sessionId: string): SessionDto {
    const session = this.findSession(sessionId)
    if (session.state !== 'scheduled') {
      throw conflict('SESSION_NOT_SCHEDULED', 'La sesión no está programada.')
    }
    if (dayOf(session.startsAt) !== this.today()) {
      throw conflict(
        'SESSION_NOT_TODAY',
        'La sesión solo se puede abrir el día de la clase.',
      )
    }
    session.state = 'open'
    this.openedAt[session.id] = Date.now()
    this.records[session.id] = Object.fromEntries(
      this.students.map((student) => [
        student.studentId,
        pendingRecord(student),
      ]),
    )
    return { ...session }
  }

  closeSession(sessionId: string): SessionDto {
    const session = this.findSession(sessionId)
    if (session.state !== 'open') {
      throw conflict('SESSION_NOT_OPEN', 'La sesión no está abierta.')
    }
    const closedAt = new Date().toISOString()
    for (const record of Object.values(this.recordsOf(sessionId))) {
      if (record.status === 'pending') {
        record.status = 'absent'
        record.updatedAt = closedAt
      }
    }
    session.state = 'closed'
    delete this.openedAt[sessionId]
    return { ...session }
  }

  checkInCode(sessionId: string): CheckInCodeDto {
    const session = this.findSession(sessionId)
    if (session.state !== 'open') {
      throw conflict('SESSION_NOT_OPEN', 'La sesión no está abierta.')
    }
    const period = codePeriodOf(Date.now())
    return {
      code: codeForPeriod(period),
      expiresAt: new Date((period + 1) * codePeriodMilliseconds).toISOString(),
    }
  }

  // POST /check-ins: el código identifica la sesión abierta. Vale el del periodo actual y el
  // anterior, por si el alumno escanea justo al cambiar. Uno anterior de esa apertura ya caducó.
  checkIn(
    email: string,
    code: string,
  ): { record: AttendanceRecordDto; created: boolean } {
    this.today()
    const now = Date.now()
    const session = this.sessions.find((item) => item.state === 'open')
    const current = codePeriodOf(now)
    const openedPeriod =
      session === undefined
        ? current
        : codePeriodOf(this.openedAt[session.id] ?? now)
    if (
      session === undefined ||
      ![current, current - 1].some((period) => codeForPeriod(period) === code)
    ) {
      for (let period = current - 2; period >= openedPeriod - 1; period -= 1) {
        if (session !== undefined && codeForPeriod(period) === code) {
          throw new ContractException(
            400,
            'Bad Request',
            'CHECK_IN_CODE_EXPIRED',
            'El código ha caducado. Escanea el QR otra vez.',
          )
        }
      }
      throw new ContractException(
        400,
        'Bad Request',
        'CHECK_IN_CODE_INVALID',
        'El código no corresponde a ninguna clase abierta.',
      )
    }
    const student = this.students.find(
      (item) => item.email === email.trim().toLowerCase(),
    )
    if (student === undefined) {
      throw notFound(
        'STUDENT_NOT_ENROLLED',
        'No estás matriculado en esta clase.',
      )
    }
    const records = (this.records[session.id] ??= {})
    const existing = records[student.studentId]
    if (existing !== undefined && existing.status !== 'pending') {
      return { record: { ...existing }, created: false }
    }
    // Presente hasta el inicio programado más lateMinutes; después, tarde.
    const limit = Date.parse(session.startsAt) + session.lateMinutes * 60_000
    const checkedInAt = new Date(now).toISOString()
    const record: AttendanceRecordDto = {
      ...pendingRecord(student),
      status: now <= limit ? 'present' : 'late',
      checkedInAt,
      // updatedBy es el propio alumno: así el panel sabe que la llegada es suya.
      updatedBy: student.studentId,
      updatedAt: checkedInAt,
    }
    records[student.studentId] = record
    return { record: { ...record }, created: true }
  }

  correctAttendance(
    sessionId: string,
    studentId: string,
    correction: AttendanceCorrectionDto,
  ): AttendanceRecordDto {
    if (
      correction.status === 'absent' &&
      correction.checkedInAt !== undefined
    ) {
      throw validationFailed([
        {
          field: 'checkedInAt',
          message: 'Un alumno ausente no tiene hora de entrada.',
        },
      ])
    }
    const session = this.findSession(sessionId)
    const student = this.findStudent(studentId)
    if (session.state !== 'open' && session.state !== 'closed') {
      throw conflict(
        'SESSION_NOT_EDITABLE',
        'La sesión no está abierta ni cerrada.',
      )
    }
    const records = (this.records[sessionId] ??= {})
    const record = (records[studentId] ??= pendingRecord(student))
    record.status = correction.status
    if (correction.status === 'absent') {
      record.checkedInAt = null
    } else if (correction.checkedInAt !== undefined) {
      record.checkedInAt = correction.checkedInAt
    }
    record.updatedBy = sampleTeacherId
    record.updatedAt = new Date().toISOString()
    record.reason = correction.reason?.trim() || null
    return { ...record }
  }

  listCourseStudents(courseId: string): CourseStudentDto[] {
    this.today()
    if (!this.sessions.some((session) => session.courseId === courseId)) {
      throw notFound('COURSE_NOT_FOUND', 'El curso no existe.')
    }
    return this.students.map((student) => ({ ...student }))
  }
}
