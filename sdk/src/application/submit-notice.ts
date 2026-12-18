import { findStudentByEmail } from '../domain/arrival'
import { attendanceError } from '../domain/attendance-errors'
import type { ClassStudent } from '../domain/attendance-record'
import {
  createClassNotice,
  describeClassNotice,
  isSameNotice,
  type ClassNoticeView,
  type NoticeClass,
  type NoticeSubmission,
} from '../domain/class-notice'
import type { ClassNoticeRepository } from '../domain/class-notice-repository'
import { err, ok, type Result } from '../shared/result'

export type SubmitNoticeInput = {
  /** Correo verificado de quien envía: decide de qué alumno es el aviso. */
  readonly email: string
  readonly students: readonly ClassStudent[]
  readonly course: NoticeClass
  readonly submission: NoticeSubmission
  readonly today: string
  readonly createdAt: string
}

export type SubmitNoticeValue = {
  readonly notice: ClassNoticeView
  readonly created: boolean
}

export type SubmitNoticeDeps = {
  readonly notices: Pick<ClassNoticeRepository, 'add'>
  readonly allowWeekendClasses?: boolean
}

export function createSubmitNotice({
  notices,
  allowWeekendClasses = false,
}: SubmitNoticeDeps) {
  return async function submitNotice(
    input: SubmitNoticeInput,
  ): Promise<Result<SubmitNoticeValue>> {
    const student = findStudentByEmail(input.students, input.email)
    if (student === undefined) {
      return err(attendanceError('STUDENT_NOT_ENROLLED'))
    }
    const notice = createClassNotice({
      submission: input.submission,
      course: input.course,
      studentId: student.studentId,
      today: input.today,
      createdAt: input.createdAt,
      allowWeekendClasses,
    })
    if (!notice.ok) {
      return notice
    }
    const added = await notices.add(notice.value)
    if (!added.ok) {
      return added
    }
    if (!isSameNotice(added.value.notice, notice.value)) {
      return err(attendanceError('NOTICE_ID_TAKEN'))
    }
    return ok({
      notice: describeClassNotice(
        added.value.notice,
        input.course,
        input.students,
      ),
      created: added.value.created,
    })
  }
}
