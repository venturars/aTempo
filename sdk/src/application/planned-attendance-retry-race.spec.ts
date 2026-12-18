import { createPlannedAttendance } from './planned-attendance'
import { createAttendanceTime } from '../domain/attendance-time'
import type { GetAttendanceScope } from './attendance-directory'
import type {
  StoredCheckInReceipt,
  StoredTeacherSession,
  TeacherSessionRepository,
} from '../domain/teacher-session-repository'
import { ok } from '../shared/result'

test('a fresh planned check-in racing a late original converges on one attendance', async () => {
  const sessionId = '11111111-1111-4111-8111-111111111111'
  const studentId = '22222222-2222-4222-8222-222222222222'
  const originalId = '33333333-3333-4333-8333-333333333333'
  const freshId = '44444444-4444-4444-8444-444444444444'
  const now = Date.parse('2026-12-12T10:00:10Z')
  const actor = {
    id: studentId,
    email: 'student@example.test',
    firstName: 'Ana',
    lastName: 'Test',
  }
  const course = { id: 'course', name: 'Curso' }
  const scheduled = {
    id: sessionId,
    date: '2026-12-12',
    startsAt: '10:00',
    endsAt: '11:00',
    room: '',
  }
  let stored: StoredTeacherSession = {
    session: {
      id: sessionId,
      courseId: course.id,
      courseName: course.name,
      startsAt: '2026-12-12T10:00:00Z',
      endsAt: '2026-12-12T11:00:00Z',
      room: '',
      state: 'open',
      lateMinutes: 10,
    },
    openedAt: now - 60_000,
    revision: 1,
    records: [],
  }
  const receipts = new Map<string, StoredCheckInReceipt>()
  let releaseOriginal!: () => void
  let originalReachedSave!: () => void
  const blocked = new Promise<void>((resolve) => {
    originalReachedSave = resolve
  })
  const release = new Promise<void>((resolve) => {
    releaseOriginal = resolve
  })
  let first = true
  const repository: TeacherSessionRepository = {
    findById: async () => ok(structuredClone(stored)),
    findFirstOpen: async () => ok(structuredClone(stored)),
    listSessionStates: async () =>
      ok([{ sessionId, state: 'open', openedAt: stored.openedAt }]),
    listAttendancesForStudent: async () => ok([]),
    findCheckInReceipt: async ({ attemptId }) =>
      ok(receipts.get(attemptId) ?? null),
    save: async (write) => {
      if (first && write.receipt?.attemptId === originalId) {
        first = false
        originalReachedSave()
        await release
      }
      if (write.revision !== stored.revision)
        return ok('stale-revision' as const)
      stored = {
        session: write.session,
        openedAt: write.openedAt,
        records: write.records,
        revision: stored.revision + 1,
      }
      if (write.receipt)
        receipts.set(write.receipt.attemptId, {
          ...write.receipt,
          sessionId,
          startsAt: stored.session.startsAt,
        })
      return ok(structuredClone(stored))
    },
  }
  const attendance = createPlannedAttendance({
    getAttendanceScope: (async () =>
      ok({
        actor,
        sessions: [{ session: scheduled, course }],
      })) as unknown as GetAttendanceScope,
    freezeScheduledSession: async () => ok(1),
    repository,
    time: createAttendanceTime('UTC'),
    now: () => now,
    codeForSession: () => '123456',
  })
  const attempt = {
    actorEmail: actor.email,
    sessionId,
    code: '123456',
    method: 'manual' as const,
  }
  const original = attendance.checkIn({ ...attempt, attemptId: originalId })
  await blocked
  try {
    const fresh = await attendance.checkIn({ ...attempt, attemptId: freshId })
    expect(fresh.ok).toBe(true)
  } finally {
    releaseOriginal()
  }
  expect((await original).ok).toBe(true)
  expect(stored.records).toHaveLength(1)
  expect(stored.records[0]).toMatchObject({ studentId, status: 'present' })
  const originalReceipt = await attendance.getCheckInReceipt({
    actorEmail: actor.email,
    sessionId,
    attemptId: originalId,
  })
  const freshReceipt = await attendance.getCheckInReceipt({
    actorEmail: actor.email,
    sessionId,
    attemptId: freshId,
  })
  for (const receipt of [originalReceipt, freshReceipt]) {
    expect(receipt).toMatchObject({
      ok: true,
      value: {
        sessionId,
        receipt: {
          checkedInAt: stored.records[0].checkedInAt,
          status: 'present',
        },
      },
    })
  }
})
