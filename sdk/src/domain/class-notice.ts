import { err, ok, type Result } from '../shared/result'
import { attendanceError } from './attendance-errors'
import type { ClassStudent } from './attendance-record'
import { parseDateOnly } from './scalars'

const MAX_REASON_LENGTH = 500
const CLOCK_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/
const SATURDAY = 6
const SUNDAY = 0

export type ClassNoticeKind = 'late' | 'absence'

export type ClassNotice = {
  readonly id: string
  readonly courseId: string
  readonly studentId: string
  readonly kind: ClassNoticeKind
  /** Día de clase del aviso, `AAAA-MM-DD`. */
  readonly date: string
  /** Hora prevista `HH:MM`; solo en un retraso. */
  readonly arrivalTime: string | null
  readonly reason: string | null
  readonly createdAt: string
}

export type ClassNoticeView = ClassNotice & {
  readonly courseName: string
  readonly studentName: string
}

export type NoticeClass = {
  readonly id: string
  readonly courseName: string
  /** Horario `HH:MM` de la clase. */
  readonly startsAt: string
  readonly endsAt: string
  readonly teacherEmail: string
}

export type NoticeSubmission = {
  readonly id: string
  readonly kind: ClassNoticeKind
  readonly date: string
  readonly arrivalTime?: string | null
  readonly reason?: string | null
}

export type CreateClassNoticeInput = {
  readonly submission: NoticeSubmission
  readonly course: NoticeClass
  readonly studentId: string
  readonly today: string
  readonly createdAt: string
  readonly allowWeekendClasses?: boolean
}

function isWeekend(date: string): boolean {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  return weekday === SATURDAY || weekday === SUNDAY
}

function checkDate(
  date: string,
  today: string,
  allowWeekendClasses: boolean,
): Result<string> {
  const parsed = parseDateOnly(date)
  if (!parsed.ok) {
    return parsed
  }
  if (parsed.value < today) {
    return err(attendanceError('NOTICE_DATE_PAST'))
  }
  if (!allowWeekendClasses && isWeekend(parsed.value)) {
    return err(attendanceError('NOTICE_NO_CLASS_THAT_DAY'))
  }
  return ok(parsed.value)
}

function checkArrivalTime(
  { kind, arrivalTime = null }: NoticeSubmission,
  course: NoticeClass,
): Result<string | null> {
  if (kind === 'absence') {
    return arrivalTime === null
      ? ok(null)
      : err(attendanceError('NOTICE_ARRIVAL_NOT_ALLOWED'))
  }
  if (arrivalTime === null) {
    return err(attendanceError('NOTICE_ARRIVAL_REQUIRED'))
  }
  const isDuringClass =
    CLOCK_TIME_PATTERN.test(arrivalTime) &&
    arrivalTime > course.startsAt &&
    arrivalTime < course.endsAt
  return isDuringClass
    ? ok(arrivalTime)
    : err(attendanceError('NOTICE_ARRIVAL_OUT_OF_CLASS'))
}

// Un motivo vacío o con solo espacios es un aviso sin motivo.
function checkReason(reason: string | null | undefined): Result<string | null> {
  const trimmed = reason?.trim() ?? ''
  if (trimmed.length > MAX_REASON_LENGTH) {
    return err(attendanceError('NOTICE_REASON_TOO_LONG'))
  }
  return ok(trimmed === '' ? null : trimmed)
}

export function createClassNotice(
  input: CreateClassNoticeInput,
): Result<ClassNotice> {
  const { submission, course } = input
  const date = checkDate(
    submission.date,
    input.today,
    input.allowWeekendClasses === true,
  )
  if (!date.ok) {
    return date
  }
  const arrivalTime = checkArrivalTime(submission, course)
  if (!arrivalTime.ok) {
    return arrivalTime
  }
  const reason = checkReason(submission.reason)
  if (!reason.ok) {
    return reason
  }
  return ok({
    id: submission.id,
    courseId: course.id,
    studentId: input.studentId,
    kind: submission.kind,
    date: date.value,
    arrivalTime: arrivalTime.value,
    reason: reason.value,
    createdAt: input.createdAt,
  })
}

// El momento de recepción no cuenta: un reenvío llega más tarde que el original.
export function isSameNotice(stored: ClassNotice, sent: ClassNotice): boolean {
  return (
    stored.courseId === sent.courseId &&
    stored.studentId === sent.studentId &&
    stored.kind === sent.kind &&
    stored.date === sent.date &&
    stored.arrivalTime === sent.arrivalTime &&
    stored.reason === sent.reason
  )
}

export function describeClassNotice(
  notice: ClassNotice,
  course: Pick<NoticeClass, 'courseName'>,
  students: readonly ClassStudent[],
): ClassNoticeView {
  const student = students.find(
    ({ studentId }) => studentId === notice.studentId,
  )
  return {
    id: notice.id,
    courseId: notice.courseId,
    courseName: course.courseName,
    studentId: notice.studentId,
    // Un aviso de alguien que ya no está en la clase se sigue mostrando.
    studentName: student?.name ?? notice.studentId,
    kind: notice.kind,
    date: notice.date,
    arrivalTime: notice.arrivalTime,
    reason: notice.reason,
    createdAt: notice.createdAt,
  }
}
