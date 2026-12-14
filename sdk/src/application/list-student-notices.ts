import { findStudentByEmail } from '../domain/arrival'
import { attendanceError } from '../domain/attendance-errors'
import type { ClassStudent } from '../domain/attendance-record'
import {
  describeClassNotice,
  type ClassNoticeView,
  type NoticeClass,
} from '../domain/class-notice'
import type { ClassNoticeRepository } from '../domain/class-notice-repository'
import { err, ok, type Result } from '../shared/result'

export type ListStudentNoticesInput = {
  /** Correo verificado de quien consulta: solo recibe sus avisos. */
  readonly email: string
  readonly students: readonly ClassStudent[]
  readonly course: NoticeClass
}

export type ListStudentNoticesDeps = {
  readonly notices: Pick<ClassNoticeRepository, 'listByStudent'>
}

export function createListStudentNotices({ notices }: ListStudentNoticesDeps) {
  return async function listStudentNotices({
    email,
    students,
    course,
  }: ListStudentNoticesInput): Promise<Result<ClassNoticeView[]>> {
    const student = findStudentByEmail(students, email)
    if (student === undefined) {
      return err(attendanceError('STUDENT_NOT_ENROLLED'))
    }
    const found = await notices.listByStudent(student.studentId)
    if (!found.ok) {
      return found
    }
    return ok(
      found.value.map((notice) =>
        describeClassNotice(notice, course, students),
      ),
    )
  }
}
