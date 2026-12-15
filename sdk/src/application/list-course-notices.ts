import type { ClassStudent } from '../domain/attendance-record'
import {
  describeClassNotice,
  type ClassNoticeView,
  type NoticeClass,
} from '../domain/class-notice'
import type { ClassNoticeRepository } from '../domain/class-notice-repository'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'

export type ListCourseNoticesInput = {
  /** Correo verificado de quien consulta. */
  readonly email: string
  readonly students: readonly ClassStudent[]
  readonly course: NoticeClass
}

export type ListCourseNoticesDeps = {
  readonly notices: Pick<ClassNoticeRepository, 'listByCourse'>
}

export function createListCourseNotices({ notices }: ListCourseNoticesDeps) {
  return async function listCourseNotices({
    email,
    students,
    course,
  }: ListCourseNoticesInput): Promise<Result<ClassNoticeView[]>> {
    if (email.trim().toLowerCase() !== course.teacherEmail) {
      return err(
        new AppError(
          'FORBIDDEN',
          'Solo el profesor de la clase puede ver sus avisos.',
        ),
      )
    }
    const found = await notices.listByCourse(course.id)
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
