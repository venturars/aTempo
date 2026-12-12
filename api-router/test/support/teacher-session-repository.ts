import { ok } from 'atempo-sdk'
import type { StoredTeacherSession, TeacherSessionRepository } from 'atempo-sdk'

export function createTestTeacherSessionRepository(): TeacherSessionRepository {
  const sessions = new Map<string, StoredTeacherSession>()
  return {
    async findById(sessionId) {
      return ok(sessions.get(sessionId) ?? null)
    },
    async findFirstOpen() {
      const session = [...sessions.values()].find(
        ({ session }) => session.state === 'open',
      )
      return ok(session ?? null)
    },
    async listAttendancesForStudent({ studentId }) {
      return ok(
        [...sessions.values()].flatMap(({ session, records }) => {
          const record = records.findLast(
            (item) => item.studentId === studentId,
          )
          if (record === undefined) {
            return []
          }
          return [
            {
              sessionId: session.id,
              startsAt: session.startsAt,
              checkedInAt: record.checkedInAt,
              status: record.status,
            },
          ]
        }),
      )
    },
    async save(write) {
      const current = sessions.get(write.session.id)
      if ((current?.revision ?? null) !== write.revision) {
        return ok('stale-revision')
      }
      const stored = { ...write, revision: (current?.revision ?? 0) + 1 }
      sessions.set(stored.session.id, stored)
      return ok(stored)
    },
  }
}
