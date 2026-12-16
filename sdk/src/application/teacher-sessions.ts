import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'
import {
  findStudentByEmail,
  registerArrival,
  type Arrival,
} from '../domain/arrival'
import {
  correctAttendance,
  validateAttendanceCorrection,
  type AttendanceCorrection,
} from '../domain/attendance-correction'
import { attendanceError } from '../domain/attendance-errors'
import {
  createPendingRecord,
  type AttendanceRecord,
  type AttendanceStatus,
  type ClassStudent,
} from '../domain/attendance-record'
import { getCheckInCode, validateCheckInCode } from '../domain/check-in-code'
import {
  closeSession,
  openSession,
  type ClassSession,
} from '../domain/class-session'
import type {
  StoredTeacherSession,
  TeacherSessionRepository,
  TeacherSessionSnapshot,
  TeacherSessionWrite,
} from '../domain/teacher-session-repository'

const MAX_WRITE_ATTEMPTS = 3

type SessionInput = {
  readonly sessionId: string
  readonly dailySession: ClassSession
}

type SessionChange<T> = {
  readonly value: T
  readonly snapshot?: TeacherSessionSnapshot
  readonly receipt?: TeacherSessionWrite['receipt']
}

export type StudentAttendance = {
  readonly sessionId: string
  readonly date: string
  readonly checkedInAt: string | null
  readonly status: Exclude<AttendanceStatus, 'pending'>
}

function sessionNotFound() {
  return new AppError(
    'NOT_FOUND',
    'La sesión no existe.',
    undefined,
    'SESSION_NOT_FOUND',
  )
}

function saveConflict() {
  return new AppError(
    'PERSISTENCE',
    'No se pudo guardar la asistencia. Vuelve a intentarlo.',
    undefined,
    'TEACHER_SESSION_WRITE_CONFLICT',
  )
}

function scheduledSession(session: ClassSession): TeacherSessionWrite {
  return { revision: null, session, openedAt: null, records: [] }
}

function dateOfSession(startsAt: string): string {
  return startsAt.slice(0, 10)
}

function checkInSessionMetadata(sessionId: string, startsAt: string) {
  return { sessionId, sessionDate: dateOfSession(startsAt) }
}

function replaceAttendance(
  records: readonly AttendanceRecord[],
  attendance: AttendanceRecord,
): AttendanceRecord[] {
  return [
    ...records.filter((record) => record.studentId !== attendance.studentId),
    attendance,
  ]
}

export function createTeacherSessions(repository: TeacherSessionRepository) {
  async function findSession({
    sessionId,
    dailySession,
  }: SessionInput): Promise<Result<StoredTeacherSession | null>> {
    const found = await repository.findById(sessionId)
    if (!found.ok || found.value !== null || sessionId !== dailySession.id) {
      return found
    }
    const inserted = await repository.save(scheduledSession(dailySession))
    if (!inserted.ok) {
      return inserted
    }
    // El alta concurrente de la misma sesión de hoy utiliza el registro ganador.
    if (inserted.value === 'stale-revision') {
      return repository.findById(sessionId)
    }
    return ok(inserted.value)
  }

  async function requireSession(
    input: SessionInput,
  ): Promise<Result<StoredTeacherSession>> {
    const found = await findSession(input)
    if (!found.ok) {
      return found
    }
    return found.value === null ? err(sessionNotFound()) : ok(found.value)
  }

  async function changeSession<T>(
    load: () => Promise<Result<TeacherSessionWrite>>,
    apply: (session: TeacherSessionWrite) => Result<SessionChange<T>>,
  ): Promise<Result<T>> {
    for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
      const current = await load()
      if (!current.ok) {
        return current
      }
      const change = apply(current.value)
      if (!change.ok) {
        return change
      }
      if (change.value.snapshot === undefined) {
        return ok(change.value.value)
      }
      const saved = await repository.save({
        ...change.value.snapshot,
        receipt: change.value.receipt,
        revision: current.value.revision,
      })
      if (!saved.ok) {
        return saved
      }
      if (saved.value !== 'stale-revision') {
        return ok(change.value.value)
      }
    }
    return err(saveConflict())
  }

  function updateSession<T>(
    input: SessionInput,
    apply: (session: TeacherSessionWrite) => Result<SessionChange<T>>,
  ): Promise<Result<T>> {
    return changeSession(async () => {
      const current = await repository.findById(input.sessionId)
      if (!current.ok) {
        return current
      }
      if (current.value !== null) {
        return ok(current.value)
      }
      // Al abrir hoy por primera vez, el alta incluye la lista inicial.
      return input.sessionId === input.dailySession.id
        ? ok(scheduledSession(input.dailySession))
        : err(sessionNotFound())
    }, apply)
  }

  return {
    async listSessions(input: SessionInput): Promise<Result<ClassSession[]>> {
      const stored = await findSession(input)
      if (!stored.ok) {
        return stored
      }
      return ok(stored.value === null ? [] : [stored.value.session])
    },

    async getSession(input: SessionInput): Promise<Result<ClassSession>> {
      const stored = await requireSession(input)
      return stored.ok ? ok(stored.value.session) : stored
    },

    async listAttendances(
      input: SessionInput & { readonly students: readonly ClassStudent[] },
    ): Promise<Result<AttendanceRecord[]>> {
      const stored = await requireSession(input)
      if (!stored.ok) {
        return stored
      }
      const records = new Map(
        stored.value.records.map((record) => [record.studentId, record]),
      )
      return ok(
        input.students.map(
          (student) =>
            records.get(student.studentId) ?? createPendingRecord(student),
        ),
      )
    },

    async listStudentAttendances(input: {
      readonly email: string
      readonly students: readonly ClassStudent[]
    }): Promise<Result<StudentAttendance[]>> {
      const student = findStudentByEmail(input.students, input.email)
      if (student === undefined) {
        return err(attendanceError('STUDENT_NOT_ENROLLED'))
      }
      const stored = await repository.listAttendancesForStudent({
        studentId: student.studentId,
      })
      if (!stored.ok) {
        return stored
      }
      const attendances = stored.value
        .toSorted(
          (left, right) =>
            Date.parse(right.startsAt) - Date.parse(left.startsAt) ||
            left.sessionId.localeCompare(right.sessionId),
        )
        .flatMap(({ sessionId, startsAt, checkedInAt, status }) =>
          status === 'pending'
            ? []
            : [
                {
                  sessionId,
                  date: dateOfSession(startsAt),
                  checkedInAt,
                  status,
                },
              ],
        )
      return ok(attendances)
    },

    openSession(
      input: SessionInput & {
        readonly today: string
        readonly students: readonly ClassStudent[]
        readonly now: number
      },
    ) {
      return updateSession(input, ({ session }) => {
        const opened = openSession({
          session,
          today: input.today,
          students: input.students,
        })
        if (!opened.ok) {
          return opened
        }
        return ok({
          value: opened.value.session,
          snapshot: { ...opened.value, openedAt: input.now },
        })
      })
    },

    closeSession(input: SessionInput & { readonly closedAt: string }) {
      return updateSession(input, ({ session, records, openedAt }) => {
        const closed = closeSession({
          session,
          records,
          closedAt: input.closedAt,
        })
        if (!closed.ok) {
          return closed
        }
        return ok({
          value: closed.value.session,
          snapshot: { ...closed.value, openedAt },
        })
      })
    },

    async checkInCode(input: SessionInput & { readonly now: number }) {
      const stored = await requireSession(input)
      return stored.ok
        ? getCheckInCode({ session: stored.value.session, now: input.now })
        : stored
    },

    async getCheckInReceipt(input: {
      readonly students: readonly ClassStudent[]
      readonly email: string
      readonly attemptId: string
      readonly sessionId?: string
    }) {
      const student = findStudentByEmail(input.students, input.email)
      if (student === undefined) return ok(null)
      const found = await repository.findCheckInReceipt({
        studentId: student.studentId,
        attemptId: input.attemptId,
        sessionId: input.sessionId,
      })
      if (!found.ok) return found
      if (found.value === null) return ok(null)
      const { sessionId, startsAt, ...receipt } = found.value
      return ok({ receipt, ...checkInSessionMetadata(sessionId, startsAt) })
    },

    async findOpenSessions(sessionIds: readonly string[]) {
      const open = []
      for (const id of sessionIds) {
        const found = await repository.findById(id)
        if (!found.ok) return found
        if (found.value?.session.state === 'open')
          open.push(found.value.session)
      }
      return ok(open)
    },

    checkIn(input: {
      readonly sessionId?: string
      readonly courseId?: string
      readonly authorizeSession?: (
        session: ClassSession,
      ) => Promise<Result<boolean>>
      readonly attemptId?: string
      readonly students: readonly ClassStudent[]
      readonly email: string
      readonly code: string
      readonly now: number
    }) {
      let sessionId: string | undefined = input.sessionId
      return changeSession<
        Arrival & { readonly sessionId: string; readonly sessionDate: string }
      >(
        async () => {
          const current =
            sessionId === undefined
              ? await repository.findFirstOpen()
              : await repository.findById(sessionId)
          if (!current.ok) {
            return current
          }
          if (
            current.value?.session.state !== 'open' ||
            (input.courseId !== undefined &&
              current.value.session.courseId !== input.courseId)
          ) {
            return err(attendanceError('CHECK_IN_CODE_INVALID'))
          }
          if (input.authorizeSession !== undefined) {
            const authorized = await input.authorizeSession(
              current.value.session,
            )
            if (!authorized.ok) return authorized
            if (!authorized.value)
              return err(attendanceError('STUDENT_NOT_ENROLLED'))
          }
          sessionId = current.value.session.id
          return ok(current.value)
        },
        (current) => {
          const validation = validateCheckInCode({
            code: input.code,
            now: input.now,
            openedAt: current.openedAt,
          })
          if (!validation.ok) {
            return validation
          }
          const student = findStudentByEmail(input.students, input.email)
          const existing = current.records.findLast(
            (record) => record.studentId === student?.studentId,
          )
          const arrival = registerArrival({
            session: current.session,
            students: input.students,
            email: input.email,
            now: input.now,
            existing,
          })
          if (!arrival.ok) {
            return arrival
          }
          const value = {
            ...arrival.value,
            ...checkInSessionMetadata(
              current.session.id,
              current.session.startsAt,
            ),
          }
          if (!arrival.value.created) {
            return ok({ value })
          }
          const { studentId, checkedInAt, status, updatedAt } =
            arrival.value.record
          return ok({
            value,
            receipt:
              input.attemptId === undefined
                ? undefined
                : {
                    attemptId: input.attemptId,
                    studentId,
                    checkedInAt,
                    status,
                    updatedAt,
                  },
            snapshot: {
              session: current.session,
              openedAt: current.openedAt,
              records: replaceAttendance(current.records, arrival.value.record),
            },
          })
        },
      )
    },

    async correctAttendance(
      input: SessionInput & {
        readonly students: readonly ClassStudent[]
        readonly studentId: string
        readonly correction: AttendanceCorrection
        readonly correctedBy: string
        readonly correctedAt: string
      },
    ) {
      const validation = validateAttendanceCorrection(input.correction)
      if (!validation.ok) {
        return validation
      }
      return updateSession<AttendanceRecord>(
        input,
        ({ session, records, openedAt }) => {
          const student = input.students.find(
            (item) => item.studentId === input.studentId,
          )
          if (student === undefined) {
            return err(
              new AppError(
                'NOT_FOUND',
                'El alumno no está matriculado.',
                undefined,
                'STUDENT_NOT_ENROLLED',
              ),
            )
          }
          const record = records.find(
            (item) => item.studentId === input.studentId,
          )
          const corrected = correctAttendance({
            session,
            record: record ?? createPendingRecord(student),
            correction: input.correction,
            correctedBy: input.correctedBy,
            correctedAt: input.correctedAt,
          })
          if (!corrected.ok) {
            return corrected
          }
          return ok({
            value: corrected.value,
            snapshot: {
              session,
              openedAt,
              records: replaceAttendance(records, corrected.value),
            },
          })
        },
      )
    },
  }
}
