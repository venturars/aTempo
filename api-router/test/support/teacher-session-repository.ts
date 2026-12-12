import { ok } from 'atempo-sdk'
import type {
  CheckInReceipt,
  StoredTeacherSession,
  TeacherSessionRepository,
} from 'atempo-sdk'

export function createTestTeacherSessionRepository(): TeacherSessionRepository {
  const sessions = new Map<string, StoredTeacherSession>()
  const receipts = new Map<
    string,
    { sessionId: string; result: CheckInReceipt }
  >()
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
    async findCheckInReceipt({ attemptId, studentId, sessionId }) {
      const receipt = receipts.get(JSON.stringify([studentId, attemptId]))
      if (sessionId !== undefined && sessionId !== receipt?.sessionId)
        return ok(null)
      return ok(receipt?.result ?? null)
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
        receipts.set(key, { sessionId: write.session.id, result })
      }
      const stored = { ...write, revision: (current?.revision ?? 0) + 1 }
      sessions.set(stored.session.id, stored)
      return ok(stored)
    },
  }
}
