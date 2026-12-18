import { createPlannedAttendance } from './planned-attendance'
import { createAttendanceTime } from '../domain/attendance-time'
import type { GetAttendanceScope } from './attendance-directory'
import type {
  StoredTeacherSession,
  TeacherSessionRepository,
} from '../domain/teacher-session-repository'
import { ok } from '../shared/result'

test.each(['close', 'issuance', 'issuance-expiry'] as const)(
  'coordinates a %s write racing closure across a rotation',
  async (blockedWrite) => {
    const first = '11111111-1111-4111-8111-111111111111'
    const second = '22222222-2222-4222-8222-222222222222'
    const student = '33333333-3333-4333-8333-333333333333'
    let instant = Date.parse('2026-12-12T10:00:29Z')
    const actor = {
      id: student,
      email: 'student@example.test',
      firstName: 'Ana',
      lastName: 'Test',
    }
    const course = { id: 'course', name: 'Course' }
    const sessions = [first, second].map((id) => ({
      session: {
        id,
        date: '2026-12-12',
        startsAt: '10:00',
        endsAt: '11:00',
        room: '',
      },
      course,
    }))
    const store = new Map<string, StoredTeacherSession>()
    for (const id of [first, second])
      store.set(id, {
        session: {
          id,
          courseId: 'course',
          courseName: 'Course',
          startsAt: '2026-12-12T10:00:00Z',
          endsAt: '2026-12-12T11:00:00Z',
          room: '',
          state: 'open',
          lateMinutes: 10,
        },
        openedAt: instant - 60_000,
        revision: 1,
        records: [],
      })
    let closeReached!: () => void
    let releaseClose!: () => void
    const blocked = new Promise<void>((resolve) => {
      closeReached = resolve
    })
    const release = new Promise<void>((resolve) => {
      releaseClose = resolve
    })
    let gate = true
    const repository: TeacherSessionRepository = {
      findById: async (id) => ok(structuredClone(store.get(id) ?? null)),
      findFirstOpen: async () => ok(null),
      listSessionStates: async () =>
        ok(
          [...store.values()].map(({ session, openedAt, closedAt }) => ({
            sessionId: session.id,
            state: session.state,
            openedAt,
            closedAt,
          })),
        ),
      listAttendancesForStudent: async () => ok([]),
      findCheckInReceipt: async () => ok(null),
      save: async (write) => {
        if (
          gate &&
          write.session.id === first &&
          write.session.state === (blockedWrite === 'close' ? 'closed' : 'open')
        ) {
          gate = false
          closeReached()
          await release
        }
        const current = store.get(write.session.id)!
        if (write.revision !== current.revision)
          return ok('stale-revision' as const)
        const saved = {
          session: write.session,
          openedAt: write.openedAt,
          closedAt: write.closedAt,
          records: write.records,
          revision: current.revision + 1,
        }
        store.set(write.session.id, saved)
        return ok(structuredClone(saved))
      },
    }
    const attendance = createPlannedAttendance({
      getAttendanceScope: (async () =>
        ok({
          actor,
          sessions,
          listCourseStudents: async () => [],
        })) as unknown as GetAttendanceScope,
      freezeScheduledSession: async () => ok(1),
      repository,
      time: createAttendanceTime('UTC'),
      now: () => instant,
      codeForSession: () => '123456',
    })
    const firstWrite =
      blockedWrite === 'close'
        ? attendance.closeSession({ actorEmail: actor.email, sessionId: first })
        : attendance.checkInCode({ actorEmail: actor.email, sessionId: first })
    await blocked
    instant += 1000
    if (blockedWrite === 'close') {
      const issued = await attendance.checkInCode({
        actorEmail: actor.email,
        sessionId: first,
      })
      expect(issued.ok).toBe(true)
      releaseClose()
      expect((await firstWrite).ok).toBe(true)
      const checkIn = await attendance.checkIn({
        actorEmail: actor.email,
        code: '123456',
        sessionId: second,
        method: 'manual',
      })
      expect(checkIn).toMatchObject({
        ok: false,
        error: { reason: 'CHECK_IN_CODE_INVALID' },
      })
      expect(store.get(second)?.records).toHaveLength(0)
    } else if (blockedWrite === 'issuance') {
      const closed = await attendance.closeSession({
        actorEmail: actor.email,
        sessionId: first,
      })
      expect(closed.ok).toBe(true)
      releaseClose()
      const issued = await firstWrite
      expect(issued).toMatchObject({
        ok: false,
        error: { reason: 'SESSION_NOT_OPEN' },
      })
    } else {
      releaseClose()
      const issued = await firstWrite
      expect(issued).toMatchObject({
        ok: true,
        value: { expiresAt: '2026-12-12T10:01:00.000Z' },
      })
      expect(store.get(first)?.revision).toBe(3)
    }
  },
)
