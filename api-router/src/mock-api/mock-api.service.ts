import { Inject, Injectable } from '@nestjs/common'
import type { Result, Sdk } from 'atempo-sdk'
import { internalError, notFound } from '../contract/contract-exception'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import type {
  AttendanceCorrectionDto,
  AttendanceRecordDto,
  CheckInCodeDto,
  CourseStudentDto,
  SessionDto,
} from './dto'
import { mapAttendanceError } from './map-attendance-error'
import {
  dayOf,
  sampleDay,
  sampleSession,
  sampleStudents,
  sampleTeacherId,
} from './sample-data'

// Las reglas de sesión y asistencia las decide la SDK. Este servicio guarda el estado en memoria,
// le pasa los datos y la hora, y guarda lo que devuelve.
function unwrapAttendance<T>(result: Result<T>): T {
  if (result.ok) {
    return result.value
  }
  throw mapAttendanceError(result.error)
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

  constructor(@Inject(ATEMPO_SDK) private readonly sdk: Sdk) {}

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

  private saveSession(session: SessionDto): void {
    const index = this.sessions.findIndex((item) => item.id === session.id)
    this.sessions[index] = session
  }

  private saveRecords(sessionId: string, records: AttendanceRecordDto[]): void {
    this.records[sessionId] = Object.fromEntries(
      records.map((record) => [record.studentId, record]),
    )
  }

  private saveRecord(sessionId: string, record: AttendanceRecordDto): void {
    this.records[sessionId] = {
      ...this.recordsOf(sessionId),
      [record.studentId]: record,
    }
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
      ...(records[student.studentId] ?? this.sdk.createPendingRecord(student)),
    }))
  }

  openSession(sessionId: string): SessionDto {
    const opened = unwrapAttendance(
      this.sdk.openSession({
        session: this.findSession(sessionId),
        today: this.today(),
        students: this.students,
      }),
    )
    this.saveSession(opened.session)
    this.saveRecords(sessionId, opened.records)
    this.openedAt[sessionId] = Date.now()
    return { ...opened.session }
  }

  closeSession(sessionId: string): SessionDto {
    const closed = unwrapAttendance(
      this.sdk.closeSession({
        session: this.findSession(sessionId),
        records: Object.values(this.recordsOf(sessionId)),
        closedAt: new Date().toISOString(),
      }),
    )
    this.saveSession(closed.session)
    this.saveRecords(sessionId, closed.records)
    delete this.openedAt[sessionId]
    return { ...closed.session }
  }

  checkInCode(sessionId: string): CheckInCodeDto {
    return unwrapAttendance(
      this.sdk.getCheckInCode({
        session: this.findSession(sessionId),
        now: Date.now(),
      }),
    )
  }

  // POST /check-ins: el código identifica la sesión abierta.
  checkIn(
    email: string,
    code: string,
  ): { record: AttendanceRecordDto; created: boolean } {
    this.today()
    const now = Date.now()
    const session = this.sessions.find((item) => item.state === 'open')
    // Sin hora de apertura guardada, la apertura es ahora.
    const openedAt =
      session === undefined ? null : (this.openedAt[session.id] ?? now)
    unwrapAttendance(this.sdk.validateCheckInCode({ code, now, openedAt }))
    if (session === undefined) {
      // No ocurre: sin sesión abierta, la SDK no da ningún código por válido.
      throw internalError()
    }
    return this.registerArrival(session, email, now)
  }

  // La SDK busca al alumno por su correo. La primera llamada lo identifica y la segunda le pasa
  // su registro guardado, para que la SDK decida si la llegada es nueva o repetida.
  private registerArrival(
    session: SessionDto,
    email: string,
    now: number,
  ): { record: AttendanceRecordDto; created: boolean } {
    const arrivalInput = { session, students: this.students, email, now }
    const firstArrival = unwrapAttendance(
      this.sdk.registerArrival({ ...arrivalInput, existing: undefined }),
    )
    const existing = this.recordsOf(session.id)[firstArrival.record.studentId]
    const arrival = unwrapAttendance(
      this.sdk.registerArrival({ ...arrivalInput, existing }),
    )
    if (arrival.created) {
      this.saveRecord(session.id, arrival.record)
    }
    return { record: { ...arrival.record }, created: arrival.created }
  }

  correctAttendance(
    sessionId: string,
    studentId: string,
    correctionDto: AttendanceCorrectionDto,
  ): AttendanceRecordDto {
    const correction = {
      status: correctionDto.status,
      // Tal como llega: la SDK distingue la hora que falta de la hora null.
      checkedInAt: correctionDto.checkedInAt,
      reason: correctionDto.reason ?? undefined,
    }
    // La corrección se valida antes de buscar la sesión y el alumno: un ausente con hora
    // responde 400 aunque la sesión no exista.
    unwrapAttendance(this.sdk.validateAttendanceCorrection(correction))
    const session = this.findSession(sessionId)
    const student = this.findStudent(studentId)
    const record =
      this.recordsOf(sessionId)[studentId] ??
      this.sdk.createPendingRecord(student)
    const corrected = unwrapAttendance(
      this.sdk.correctAttendance({
        session,
        record,
        correction,
        correctedBy: sampleTeacherId,
        correctedAt: new Date().toISOString(),
      }),
    )
    this.saveRecord(sessionId, corrected)
    return { ...corrected }
  }

  listCourseStudents(courseId: string): CourseStudentDto[] {
    this.today()
    if (!this.sessions.some((session) => session.courseId === courseId)) {
      throw notFound('COURSE_NOT_FOUND', 'El curso no existe.')
    }
    return this.students.map((student) => ({ ...student }))
  }
}
