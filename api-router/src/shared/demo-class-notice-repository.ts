import type { ClassNotice, ClassNoticeRepository } from 'atempo-sdk'

const ok = <T>(value: T) => ({ ok: true as const, value })

// Un almacén en memoria con la regla de la base: un identificador guardado no se reescribe.
export function createDemoClassNoticeRepository(): ClassNoticeRepository {
  const notices: ClassNotice[] = []
  return {
    async add(notice) {
      const existing = notices.find(({ id }) => id === notice.id)
      if (existing !== undefined) {
        return ok({ notice: existing, created: false })
      }
      notices.push(notice)
      return ok({ notice, created: true })
    },
    async listByCourse(courseId) {
      return ok(notices.filter((notice) => notice.courseId === courseId))
    },
    async listByStudent(studentId) {
      return ok(notices.filter((notice) => notice.studentId === studentId))
    },
  }
}
