import { InMemoryPersonRepository } from '../infrastructure/in-memory-person-repository'
import type { AdminDirectoryState } from '../domain/admin-directory-state'
import type {
  StoredTeacherSession,
  TeacherSessionRepository,
} from '../domain/teacher-session-repository'
import { ok } from '../shared/result'
import { createSdk } from './create-sdk'

const org = '00000000-0000-4000-8000-000000000001'
const admin = '00000000-0000-4000-8000-000000000002'
const teacher = '00000000-0000-4000-8000-000000000003'
const date = '2026-12-13'

async function fixture() {
  const state: Pick<AdminDirectoryState, 'people' | 'organizations'> = {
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
  }
  let stored: StoredTeacherSession | null = null
  let pause = false
  let entered!: () => void
  let release!: () => void
  const blocked = new Promise<void>((resolve) => {
    entered = resolve
  })
  const resume = new Promise<void>((resolve) => {
    release = resolve
  })
  const repository: TeacherSessionRepository = {
    findById: async () => {
      if (pause) {
        pause = false
        entered()
        await resume
      }
      return ok(stored)
    },
    listSessionStates: async () => ok([]),
    findFirstOpen: async () => ok(null),
    listAttendancesForStudent: async () => ok([]),
    findCheckInReceipt: async () => ok(null),
    save: async (value) => {
      stored = { ...value, revision: 1 }
      return ok(stored)
    },
  }
  const sdk = createSdk({
    persons: new InMemoryPersonRepository(state.people, state.organizations),
    teacherSessionRepository: repository,
    attendanceTimeZone: 'UTC',
    now: () => Date.parse(`${date}T09:00:00Z`),
  })
  const actor = { actorEmail: 'admin@example.test', organizationId: org }
  const course = await sdk.createPlanningCourse({
    ...actor,
    name: 'Curso',
    teacherId: teacher,
    studentIds: [],
  })
  if (!course.ok) throw new Error('failed to create course')
  const courseInput = { ...actor, courseId: course.value.id }
  const planned = await sdk.createScheduledSession({
    ...courseInput,
    date,
    startsAt: '09:00',
    endsAt: '10:00',
    room: 'Aula',
  })
  if (!planned.ok) throw new Error('failed to create session')
  const sessionId = planned.value.id
  return {
    pause: () => {
      pause = true
    },
    blocked,
    release,
    open: () =>
      sdk.plannedAttendance.openSession({
        actorEmail: 'teacher@example.test',
        sessionId,
      }),
    edit: () =>
      sdk.modifyScheduledSession({
        ...courseInput,
        sessionId,
        date,
        startsAt: '11:00',
        endsAt: '12:00',
        room: 'Aula',
        version: 1,
      }),
    remove: () => sdk.removeScheduledSession({ ...courseInput, sessionId }),
    snapshot: () => stored,
  }
}

describe('in-memory SDK concurrency', () => {
  it.each(['edit', 'remove'] as const)(
    'serializes an opening ahead of %s',
    async (operation) => {
      const test = await fixture()
      test.pause()
      const opening = test.open()
      await test.blocked
      const change = test[operation]()
      test.release()
      expect((await opening).ok).toBe(true)
      expect((await change).ok).toBe(false)
    },
  )
  it('lets an earlier edit finish before opening the updated schedule', async () => {
    const test = await fixture()
    test.pause()
    const editing = test.edit()
    await test.blocked
    const opening = test.open()
    test.release()
    expect((await editing).ok).toBe(true)
    expect((await opening).ok).toBe(true)
    expect(test.snapshot()?.session.startsAt).toBe(`${date}T11:00:00+00:00`)
  })
})
