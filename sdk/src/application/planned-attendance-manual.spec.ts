import { createPlannedAttendance } from './planned-attendance'
import { createAttendanceTime } from '../domain/attendance-time'
import type { GetAttendanceScope } from './attendance-directory'
import type {
  TeacherSessionRepository,
  TeacherSessionWrite,
} from '../domain/teacher-session-repository'
import { err, ok } from '../shared/result'
import { AppError } from '../shared/app-error'

describe('planned attendance manual codes', () => {
  it('does not infer a different class from a code colliding across periods', async () => {
    const first = '11111111-1111-4111-8111-111111111111'
    const second = '22222222-2222-4222-8222-222222222222'
    const student = '33333333-3333-4333-8333-333333333333'
    const now = Date.parse('2026-12-12T10:00:35Z')
    const period = Math.floor(now / 30_000)
    const actor = {
      id: student,
      email: 'student@example.test',
      firstName: 'Ana',
      lastName: 'Test',
    }
    const course = { id: 'course', name: 'Curso' }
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
    let collision = false
    let replay = false
    let revoked = false
    let revokeOnStale = false
    const scope = async () =>
      ok({
        actor,
        sessions: revoked ? [] : collision ? sessions.slice(1) : sessions,
      })
    const save = jest.fn(async (value: TeacherSessionWrite) => {
      if (revokeOnStale) {
        revoked = true
        return ok('stale-revision' as const)
      }
      return ok({ ...value, revision: 1 })
    })
    const findById = jest.fn(async (id: string) =>
      ok({
        session: {
          id,
          courseId: 'course',
          courseName: 'Curso',
          startsAt: '2026-12-12T10:00:00Z',
          endsAt: '2026-12-12T11:00:00Z',
          room: '',
          state: 'open',
          lateMinutes: 10,
        },
        openedAt: now - 60_000,
        revision: 0,
        records: replay
          ? [
              {
                studentId: student,
                name: 'Ana Test',
                status: 'present',
                checkedInAt: new Date(now).toISOString(),
                updatedAt: new Date(now).toISOString(),
                updatedBy: student,
                reason: null,
              },
            ]
          : [],
      }),
    )
    const attendance = createPlannedAttendance({
      getAttendanceScope: scope as unknown as GetAttendanceScope,
      freezeScheduledSession: async () => ok(1),
      repository: {
        findById,
        save,
        findCheckInReceipt: async () =>
          ok(
            replay
              ? {
                  sessionId: second,
                  startsAt: '2026-12-12T10:00:00Z',
                  status: 'present',
                  checkedInAt: new Date(now).toISOString(),
                  updatedAt: new Date(now).toISOString(),
                }
              : null,
          ),
        listSessionStates: async () =>
          ok([
            {
              sessionId: first,
              state: collision ? 'closed' : 'open',
              openedAt: now - 60_000,
              closedAt: collision ? now - 5_000 : null,
            },
            { sessionId: second, state: 'open', openedAt: now - 60_000 },
          ]),
      } as unknown as TeacherSessionRepository,
      time: createAttendanceTime('UTC'),
      now: () => now,
      codeForSession: (id, p) =>
        (id === first && (p === period - 1 || (collision && p === period))) ||
        (id === second && p === period)
          ? '123456'
          : '654321',
    })

    const missingTarget = await attendance.checkIn({
      actorEmail: actor.email,
      code: '123456',
    })
    expect(missingTarget.ok).toBe(false)
    expect(save).not.toHaveBeenCalled()
    const expired = await attendance.checkIn({
      actorEmail: actor.email,
      code: '123456',
      sessionId: first,
      method: 'manual',
    })
    expect(expired.ok).toBe(false)
    expect(save).not.toHaveBeenCalled()
    const selected = await attendance.checkIn({
      actorEmail: actor.email,
      code: '123456',
      sessionId: second,
      method: 'manual',
    })
    expect(selected.ok).toBe(true)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][0].session.id).toBe(second)

    // A closed class not accessible to this student still makes the code ambiguous.
    collision = true
    save.mockClear()
    const ambiguous = await attendance.checkIn({
      actorEmail: actor.email,
      code: '123456',
      sessionId: second,
      method: 'manual',
    })
    expect(ambiguous.ok).toBe(false)
    replay = true
    const recovered = await attendance.checkIn({
      actorEmail: actor.email,
      code: '123456',
      sessionId: second,
      attemptId: '44444444-4444-4444-8444-444444444444',
    })
    expect(recovered.ok).toBe(true)
    expect(save).not.toHaveBeenCalled()
    replay = false
    for (const method of ['qr', undefined] as const) {
      const sameCollision = await attendance.checkIn({
        actorEmail: actor.email,
        code: '123456',
        sessionId: second,
        method,
      })
      expect(sameCollision.ok).toBe(false)
    }
    expect(save).not.toHaveBeenCalled()
    collision = false
    const validQr = await attendance.checkIn({
      actorEmail: actor.email,
      code: '123456',
      sessionId: second,
      method: 'qr',
    })
    expect(validQr.ok).toBe(true)
    expect(save).toHaveBeenCalledTimes(1)

    save.mockClear()
    revokeOnStale = true
    const revokedDuringRetry = await attendance.checkIn({
      actorEmail: actor.email,
      code: '123456',
      sessionId: second,
      attemptId: '44444444-4444-4444-8444-444444444444',
    })
    expect(revokedDuringRetry.ok).toBe(false)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['colliding', true],
    ['noncolliding', false],
  ])(
    'rechecks all classes after a concurrent %s opening',
    async (_label, colliding) => {
      const first = '11111111-1111-4111-8111-111111111111'
      const second = '22222222-2222-4222-8222-222222222222'
      const now = Date.parse('2026-12-12T10:00:35Z')
      const actor = {
        id: 'student',
        email: 'student@example.test',
        firstName: 'Ana',
        lastName: 'Test',
      }
      const course = { id: 'course', name: 'Course' }
      const session = {
        id: first,
        date: '2026-12-12',
        startsAt: '10:00',
        endsAt: '11:00',
        room: '',
      }
      const states = [
        { sessionId: first, state: 'open' as const, openedAt: now - 60_000 },
      ]
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      let reached!: () => void
      const started = new Promise<void>((resolve) => {
        reached = resolve
      })
      let written = false
      let alwaysStale = false
      let unavailable = false
      const save = jest.fn(async (value: TeacherSessionWrite) => {
        reached()
        await gate
        if (alwaysStale || value.expectedStates?.length !== states.length)
          return ok('stale-revision' as const)
        written = true
        return ok({ ...value, revision: 1 })
      })
      const attendance = createPlannedAttendance({
        getAttendanceScope: (async () =>
          ok({
            actor,
            sessions: [{ session, course }],
          })) as unknown as GetAttendanceScope,
        freezeScheduledSession: async () => ok(1),
        repository: {
          listSessionStates: async () =>
            unavailable
              ? err(new AppError('PERSISTENCE', 'unavailable'))
              : ok([...states]),
          findById: async (id: string) =>
            ok({
              revision: 1,
              openedAt: now - 60_000,
              records: [],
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
            }),
          save,
        } as unknown as TeacherSessionRepository,
        time: createAttendanceTime('UTC'),
        now: () => now,
        codeForSession: (id) =>
          id === second && !colliding ? '654321' : '123456',
      })
      const pending = attendance.checkIn({
        actorEmail: actor.email,
        sessionId: first,
        code: '123456',
      })
      await started
      states.push({ sessionId: second, state: 'open', openedAt: now + 1 })
      release()
      const result = await pending
      expect(result.ok).toBe(!colliding)
      expect(save).toHaveBeenCalledTimes(colliding ? 1 : 2)
      expect(written).toBe(!colliding)
      if (!colliding) {
        alwaysStale = true
        written = false
        save.mockClear()
        const exhausted = await attendance.checkIn({
          actorEmail: actor.email,
          sessionId: first,
          code: '123456',
        })
        expect(exhausted.ok).toBe(false)
        expect(save).toHaveBeenCalledTimes(3)
        expect(written).toBe(false)
        unavailable = true
        save.mockClear()
        const failed = await attendance.checkIn({
          actorEmail: actor.email,
          sessionId: first,
          code: '123456',
        })
        expect(failed.ok).toBe(false)
        expect(save).not.toHaveBeenCalled()
      }
    },
  )
})
