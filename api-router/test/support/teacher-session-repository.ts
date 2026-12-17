import { ok } from 'atempo-sdk'
import type {
  StoredCheckInReceipt,
  StoredTeacherSession,
  TeacherSessionRepository,
} from 'atempo-sdk'

export function createTestTeacherSessionRepository(): TeacherSessionRepository {
  const sessions = new Map<string, StoredTeacherSession>()
  const receipts = new Map<string, StoredCheckInReceipt>()
  return {
    async findById(sessionId) {
      return ok(sessions.get(sessionId) ?? null)
    },
    async listSessionStates(openOnly) {
      return ok(
        [...sessions.values()]
          .filter(({ session }) => !openOnly || session.state === 'open')
          .map(({ session, openedAt, closedAt }) => ({
            sessionId: session.id,
            state: session.state,
            openedAt,
            closedAt,
          })),
      )
    },
    async findFirstOpen(courseId) {
      const session = [...sessions.values()].find(
        ({ session }) =>
          session.state === 'open' &&
          (courseId === undefined || session.courseId === courseId),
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
    async findCheckInReceipt({ attemptId, studentId, sessionId }) {
      const receipt = receipts.get(JSON.stringify([studentId, attemptId]))
      if (sessionId !== undefined && sessionId !== receipt?.sessionId)
        return ok(null)
      return ok(receipt ?? null)
    },
    async save({ receipt, ...write }) {
      const current = sessions.get(write.session.id)
      if ((current?.revision ?? null) !== write.revision) {
        return ok('stale-revision')
      }
      if (receipt) {
        const { studentId, attemptId, ...result } = receipt
        const key = JSON.stringify([studentId, attemptId])
        if (receipts.has(key)) return ok('stale-revision')
        receipts.set(key, {
          ...result,
          sessionId: write.session.id,
          startsAt: write.session.startsAt,
        })
      }
      const stored = { ...write, revision: (current?.revision ?? 0) + 1 }
      sessions.set(stored.session.id, stored)
      return ok(stored)
    },
  }
}
