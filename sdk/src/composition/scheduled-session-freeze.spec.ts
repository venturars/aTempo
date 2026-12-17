import { createSdk } from './create-sdk'
import { err, ok } from '../shared/result'
import { AppError } from '../shared/app-error'
import type {
  AdminDirectoryState,
  AdminDirectoryStore,
} from '../domain/admin-directory-state'
import type {
  StoredTeacherSession,
  TeacherSessionRepository,
} from '../domain/teacher-session-repository'

const org = '00000000-0000-4000-8000-000000000001'
const admin = '00000000-0000-4000-8000-000000000002'
const teacher = '00000000-0000-4000-8000-000000000003'
const course = '00000000-0000-4000-8000-000000000004'
const session = '00000000-0000-4000-8000-000000000005'
const date = '2026-12-13'

function fixture(
  options: {
    timeZone?: string
    storedDate?: string
    startsAt?: string
    endsAt?: string
  } = {},
) {
  let revision = 1
  let state: AdminDirectoryState = {
    version: 2,
    organizations: [{ id: org, name: 'Academia', taxId: 'B87654321' }],
    people: [
      {
        id: admin,
        organizationId: org,
        identificationDocument: '11111111A',
        email: 'admin@example.test',
        firstName: 'Admin',
        lastName: 'Uno',
        birthDate: null,
        phone: null,
        invitationStatus: 'active',
        roles: ['organization_admin'],
      },
      {
        id: teacher,
        organizationId: org,
        identificationDocument: '22222222B',
        email: 'teacher@example.test',
        firstName: 'Teacher',
        lastName: 'Uno',
        birthDate: null,
        phone: null,
        invitationStatus: 'active',
        roles: ['teacher'],
      },
    ],
    courses: [],
    enrollments: [],
    planningCourseReceipts: [],
    planningCourses: [
      {
        id: course,
        organizationId: org,
        name: 'Curso',
        teacherId: teacher,
        studentIds: [],
        version: 1,
      },
    ],
    sessions: [
      {
        id: session,
        organizationId: org,
        courseId: course,
        date: options.storedDate ?? date,
        startsAt: options.startsAt ?? '09:00',
        endsAt: options.endsAt ?? '10:00',
        room: 'Aula',
        version: 1,
      },
    ],
  }
  let stored: StoredTeacherSession | null = null
  let concurrentEdit = false
  let concurrentFreeze = false
  let sqliteReadFailure = false
  let sqliteSaveFailure = false
  let directorySaveFailure = false
  let recoveryEnabled = false
  let fence = 0
  let now = Date.parse(`${options.storedDate ?? date}T09:00:00Z`)
  const store: AdminDirectoryStore = {
    read: async () => ok({ revision, state: structuredClone(state) }),
    save: async (change) => {
      if (directorySaveFailure)
        return err(new AppError('PERSISTENCE', 'PostgreSQL indisponible'))
      if (concurrentFreeze) {
        concurrentFreeze = false
        state = {
          ...state,
          sessions: state.sessions.map((s) => ({
            ...s,
            attendanceFrozen: true,
          })),
        }
        revision++
      }
      if (concurrentEdit) {
        concurrentEdit = false
        state = {
          ...state,
          sessions: state.sessions.map((s) => ({
            ...s,
            startsAt: '11:00',
            endsAt: '12:00',
            version: 2,
          })),
        }
        revision++
      }
      if (change.revision !== revision) return ok(false)
      if (change.changes.upserts?.sessions)
        state = { ...state, sessions: change.changes.upserts.sessions }
      revision++
      return ok(true)
    },
  }
  const repository: TeacherSessionRepository = {
    cancelOpening: async (_id, generation) => {
      if (!recoveryEnabled) return ok(false)
      if (sqliteReadFailure)
        return err(new AppError('PERSISTENCE', 'SQLite indisponible'))
      if (stored) return ok(false)
      fence = Math.max(fence, generation)
      return ok(true)
    },
    findById: async () =>
      sqliteReadFailure
        ? err(new AppError('PERSISTENCE', 'SQLite indisponible'))
        : ok(stored),
    listSessionStates: async () => ok([]),
    findFirstOpen: async () => ok(null),
    listAttendancesForStudent: async () => ok([]),
    findCheckInReceipt: async () => ok(null),
    save: async (write) => {
      if (sqliteSaveFailure)
        return err(new AppError('PERSISTENCE', 'SQLite indisponible'))
      if (write.revision === null && fence && (write.generation ?? 0) <= fence)
        return ok('stale-revision')
      stored = { ...write, revision: 1 }
      return ok(stored)
    },
  }
  const sdk = createSdk({
    adminState: store,
    teacherSessionRepository: repository,
    attendanceTimeZone: options.timeZone ?? 'UTC',
    now: () => now,
  })
  const edit = () =>
    sdk.modifyScheduledSession({
      actorEmail: 'admin@example.test',
      organizationId: org,
      courseId: course,
      sessionId: session,
      date,
      startsAt: '11:00',
      endsAt: '12:00',
      room: 'Aula',
      version: 1,
    })
  const open = () =>
    sdk.plannedAttendance.openSession({
      actorEmail: 'teacher@example.test',
      sessionId: session,
    })
  const remove = () =>
    sdk.removeScheduledSession({
      actorEmail: 'admin@example.test',
      organizationId: org,
      courseId: course,
      sessionId: session,
    })
  const removeCourse = () =>
    sdk.removePlanningCourse({
      actorEmail: 'admin@example.test',
      organizationId: org,
      courseId: course,
    })
  const legacy = (mismatch = false) => {
    stored = {
      revision: 1,
      openedAt: Date.parse(`${date}T09:00:00Z`),
      records: [],
      session: {
        id: session,
        courseId: course,
        courseName: 'Curso',
        startsAt: `${date}T${mismatch ? '08' : '09'}:00:00+00:00`,
        endsAt: `${date}T10:00:00+00:00`,
        room: 'Aula',
        lateMinutes: 10,
        state: 'open',
      },
    }
  }
  return {
    sdk,
    edit,
    open,
    remove,
    removeCourse,
    legacy,
    concurrentEdit: () => {
      concurrentEdit = true
    },
    concurrentFreeze: () => {
      concurrentFreeze = true
    },
    snapshot: () => stored,
    writeLateOpening: () => {
      if (!stored) throw new Error('No stored session')
      return repository.save({ ...stored, revision: null, generation: 1 })
    },
    failRead: (value: boolean) => {
      sqliteReadFailure = value
    },
    failSave: (value: boolean) => {
      sqliteSaveFailure = value
    },
    failDirectorySave: (value: boolean) => {
      directorySaveFailure = value
    },
    enableRecovery: () => {
      recoveryEnabled = true
    },
    nextDay: () => {
      now += 86_400_000
    },
  }
}

describe('planned attendance schedule reservation', () => {
  it('rejects invalid legacy schedules before reserving attendance', async () => {
    const test = fixture({
      timeZone: 'Europe/Madrid',
      storedDate: '2027-03-28',
      startsAt: '02:50',
      endsAt: '03:10',
    })
    const opened = await test.open()
    expect(opened.ok).toBe(false)
    if (!opened.ok) expect(opened.error.reason).toBe('SCHEDULE_INVALID_TIME')
    expect(test.snapshot()).toBeNull()
    expect((await test.edit()).ok).toBe(true)
  })

  it('rejects invalid schedule changes and an invalid date in a batch', async () => {
    const { sdk } = fixture({ timeZone: 'Europe/Madrid' })
    const fields = {
      actorEmail: 'admin@example.test',
      organizationId: org,
      courseId: course,
      date: '2027-03-28',
      startsAt: '02:50',
      endsAt: '03:10',
      room: 'Aula',
    }
    expect((await sdk.createScheduledSession(fields)).ok).toBe(false)
    expect(
      (
        await sdk.modifyScheduledSession({
          ...fields,
          sessionId: session,
          version: 1,
        })
      ).ok,
    ).toBe(false)
    expect(
      (
        await sdk.createScheduledSessionBatch({
          ...fields,
          dates: ['2027-03-27', '2027-03-28'],
        })
      ).ok,
    ).toBe(false)
    const result = await sdk.listScheduledSessions({
      actorEmail: fields.actorEmail,
      organizationId: org,
      courseId: course,
    })
    expect(result.ok && result.value).toHaveLength(1)
  })
  it('recovers a failed opening after midnight before editing', async () => {
    const test = fixture()
    test.failSave(true)
    expect((await test.open()).ok).toBe(false)
    test.nextDay()
    test.enableRecovery()
    expect((await test.edit()).ok).toBe(true)
  })
  it('refuses to edit the schedule after the attendance list is opened', async () => {
    const test = fixture()
    expect((await test.open()).ok).toBe(true)
    expect((await test.edit()).ok).toBe(false)
  })

  it('retries the reservation after a competing edit and opens the updated schedule', async () => {
    const test = fixture()
    test.concurrentEdit()
    expect((await test.open()).ok).toBe(true)
    expect(test.snapshot()?.session.startsAt).toBe(`${date}T11:00:00+00:00`)
  })

  it('rejects a stale edit when a reservation commits first', async () => {
    const test = fixture()
    test.concurrentFreeze()
    expect((await test.edit()).ok).toBe(false)
  })

  it('refuses deletion of an opened session and its course', async () => {
    const test = fixture()
    expect((await test.open()).ok).toBe(true)
    expect((await test.remove()).ok).toBe(false)
    expect((await test.removeCourse()).ok).toBe(false)
  })

  it('protects an existing legacy snapshot before the first reservation', async () => {
    const test = fixture()
    test.legacy()
    expect((await test.edit()).ok).toBe(false)
    expect((await test.remove()).ok).toBe(false)
    expect((await test.removeCourse()).ok).toBe(false)
  })

  it('refuses to open a legacy list when its stored schedule differs', async () => {
    const test = fixture()
    test.legacy(true)
    expect((await test.open()).ok).toBe(false)
    expect((await test.edit()).ok).toBe(false)
  })

  it('rejects editing if SQLite cannot establish that no snapshot exists', async () => {
    const test = fixture()
    test.failRead(true)
    expect((await test.edit()).ok).toBe(false)
    expect((await test.remove()).ok).toBe(false)
    expect((await test.open()).ok).toBe(false)
  })

  it('keeps the reservation after a failed opening and permits retry', async () => {
    const test = fixture()
    test.failSave(true)
    expect((await test.open()).ok).toBe(false)
    expect((await test.edit()).ok).toBe(false)
    test.failSave(false)
    test.enableRecovery()
    expect((await test.open()).ok).toBe(true)
  })

  it('reopens after cancellation succeeds but the directory update fails', async () => {
    const test = fixture()
    test.failSave(true)
    expect((await test.open()).ok).toBe(false)
    test.enableRecovery()
    test.failDirectorySave(true)
    expect((await test.edit()).ok).toBe(false)
    test.failDirectorySave(false)
    test.failSave(false)
    expect((await test.open()).ok).toBe(true)
    expect(test.snapshot()?.session.startsAt).toBe(`${date}T09:00:00+00:00`)
    const late = await test.writeLateOpening()
    expect(late.ok && late.value).toBe('stale-revision')
  })
})

describe('in-memory schedule serialization', () => {
  it('does not allow an edit to pass a reservation waiting for SQLite', async () => {
    let frozen = false
    let release!: () => void
    let entered!: () => void
    const waiting = new Promise<void>((resolve) => {
      release = resolve
    })
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    const raw = {
      freezeScheduledSession: async () => {
        entered()
        await waiting
        frozen = true
        return ok(undefined)
      },
      modifyScheduledSession: async () =>
        frozen ? err(new AppError('CONFLICT', 'frozen')) : ok(undefined),
      removeScheduledSession: async () => ok(undefined),
      removePlanningCourse: async () => ok(undefined),
    }
    const { createSerializedDirectory } = await import('./create-sdk')
    const wrapped = createSerializedDirectory(
      raw as unknown as Parameters<typeof createSerializedDirectory>[0],
    )
    const opening = wrapped.freezeScheduledSession({
      actorEmail: 'teacher@example.test',
      sessionId: session,
      today: date,
    })
    await started
    const editing = wrapped.modifyScheduledSession({
      actorEmail: 'admin@example.test',
      organizationId: org,
      courseId: course,
      sessionId: session,
      date,
      startsAt: '11:00',
      endsAt: '12:00',
      room: 'Aula',
      version: 1,
    })
    release()
    expect((await opening).ok).toBe(true)
    expect((await editing).ok).toBe(false)
  })
})
