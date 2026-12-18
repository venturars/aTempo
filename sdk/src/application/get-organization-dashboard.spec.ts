import { InMemoryPersonRepository } from '../infrastructure/in-memory-person-repository'
import { InMemoryPlanningRepository } from '../infrastructure/in-memory-planning-repository'
import { asEmail } from '../domain/email'
import { asIdentificationDocument, asTaxId } from '../domain/identifier'
import type {
  OperationalAttendanceStatus,
  OperationalSession,
  OperationalSessionRepository,
  OperationalSessionStatus,
  OperationalSessionWithAttendances,
} from '../domain/operational-session-repository'
import type { Organization } from '../domain/organization'
import type { OrganizationPerson } from '../domain/person'
import type { PlanningCourse } from '../domain/planning'
import type { OrganizationRepository } from '../domain/organization-repository'
import { asUuid, type DateOnly, type Uuid } from '../domain/scalars'
import { asNonEmptyText } from '../domain/text'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'
import { createGetOrganizationDashboard } from './get-organization-dashboard'

const today = '2026-12-14' as DateOnly
const madrid = 'Europe/Madrid'

function uuid(sequence: number): Uuid {
  return asUuid(`00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`)
}

const neoland: Organization = {
  id: uuid(1),
  name: asNonEmptyText('Neoland'),
  taxId: asTaxId('B87654321'),
}
const academy: Organization = {
  id: uuid(2),
  name: asNonEmptyText('Academia Sur'),
  taxId: asTaxId('A12345674'),
}

function person(
  sequence: number,
  organization: Organization,
  firstName: string,
  roles: OrganizationPerson['roles'],
  invitationStatus: OrganizationPerson['invitationStatus'] = 'active',
): OrganizationPerson {
  return {
    id: uuid(sequence),
    organizationId: organization.id,
    identificationDocument: asIdentificationDocument(`1234${sequence}X`),
    email: asEmail(`${firstName.toLowerCase()}${sequence}@atempo.test`),
    firstName: asNonEmptyText(firstName),
    lastName: asNonEmptyText('Prueba'),
    birthDate: null,
    phone: null,
    invitationStatus,
    roles,
  }
}

const adminNeoland = person(10, neoland, 'Ventura', ['organization_admin'])
const adminAcademy = person(11, academy, 'Irene', ['organization_admin'])
const pendingAdmin = person(
  12,
  neoland,
  'Pablo',
  ['organization_admin'],
  'pending',
)
const studentNeoland = person(20, neoland, 'Ada', ['student'])
const studentAcademy = person(21, academy, 'Eva', ['student'])

function course(sequence: number, organization: Organization): PlanningCourse {
  return {
    id: uuid(sequence),
    organizationId: organization.id,
    name: asNonEmptyText(`Curso ${sequence}`),
    teacherId: adminNeoland.id,
    studentIds: [],
    version: 1,
  }
}

const courseNeoland = course(100, neoland)
const courseAcademy = course(200, academy)

type StoredSession = {
  session: OperationalSession
  marks: { studentId: string; status: OperationalAttendanceStatus }[]
}

// Almacén en memoria de la API operativa: cada lectura usa el estado actual.
function operationalStore(
  sessions: StoredSession[],
): OperationalSessionRepository & {
  correct(
    sessionId: string,
    studentId: string,
    status: OperationalAttendanceStatus,
  ): void
  readCount: { detail: number }
} {
  const readCount = { detail: 0 }
  return {
    readCount,
    correct(sessionId, studentId, status) {
      const found = sessions.find(({ session }) => session.id === sessionId)
      const mark = found?.marks.find(
        (candidate) => candidate.studentId === studentId,
      )
      if (mark) mark.status = status
    },
    async listSessionsByCourse(
      courseId,
    ): Promise<Result<OperationalSession[]>> {
      return ok(
        sessions
          .filter(({ session }) => session.courseId === courseId)
          .map(({ session }) => ({ ...session })),
      )
    },
    async findSessionWithAttendances(
      sessionId,
    ): Promise<Result<OperationalSessionWithAttendances | null>> {
      readCount.detail += 1
      const found = sessions.find(({ session }) => session.id === sessionId)
      if (!found) return ok(null)
      return ok({
        session: { ...found.session },
        attendances: found.marks.map((mark) => ({ ...mark })),
      })
    },
  }
}

function stored(
  courseId: string,
  id: string,
  startsAt: string,
  status: OperationalSessionStatus,
  expectedCount: number | null,
  marks: [string, OperationalAttendanceStatus][] = [],
): StoredSession {
  return {
    session: { id, courseId, startsAt, status, expectedCount },
    marks: marks.map(([studentId, status]) => ({ studentId, status })),
  }
}

function organizationsFrom(
  ...organizations: Organization[]
): Pick<OrganizationRepository, 'findById'> {
  return {
    findById: async (id) =>
      organizations.find((organization) => organization.id === id) ?? null,
  }
}

function setup(options: {
  people: OrganizationPerson[]
  courses: PlanningCourse[]
  sessions: StoredSession[]
  organizations?: Organization[]
}) {
  const persons = new InMemoryPersonRepository(options.people, [
    neoland,
    academy,
  ])
  const planning = new InMemoryPlanningRepository(options.courses)
  const operationalSessions = operationalStore(options.sessions)
  const getOrganizationDashboard = createGetOrganizationDashboard({
    organizations: organizationsFrom(
      ...(options.organizations ?? [neoland, academy]),
    ),
    persons,
    planning,
    operationalSessions,
  })
  return { getOrganizationDashboard, operationalSessions }
}

describe('getOrganizationDashboard', () => {
  it('shows each administrator only the records of her organization', async () => {
    const { getOrganizationDashboard } = setup({
      people: [adminNeoland, adminAcademy, studentNeoland, studentAcademy],
      courses: [courseNeoland, courseAcademy],
      sessions: [
        stored(
          courseNeoland.id,
          'neoland-1',
          '2026-12-02T09:00:00Z',
          'closed',
          1,
          [[studentNeoland.id, 'absent']],
        ),
        stored(
          courseAcademy.id,
          'academy-1',
          '2026-12-02T09:00:00Z',
          'closed',
          1,
          [[studentAcademy.id, 'absent']],
        ),
      ],
    })

    const result = await getOrganizationDashboard({
      actorEmail: adminNeoland.email,
      today,
      timeZone: madrid,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    const serialized = JSON.stringify(result.value)
    expect(result.value.organization).toBe('Neoland')
    expect(result.value.courses.map(({ id }) => id)).toEqual([courseNeoland.id])
    expect(result.value.courses[0].absences.count).toBe(1)
    expect(serialized).not.toContain(studentAcademy.id)
    expect(serialized).not.toContain('Academia Sur')
    expect(serialized).not.toContain('Eva')
  })

  it('reflects a corrected record on the next read', async () => {
    const { getOrganizationDashboard, operationalSessions } = setup({
      people: [adminNeoland, studentNeoland],
      courses: [courseNeoland],
      sessions: [
        stored(courseNeoland.id, 'day', '2026-12-03T09:00:00Z', 'closed', 1, [
          [studentNeoland.id, 'present'],
        ]),
      ],
    })
    const input = { actorEmail: adminNeoland.email, today, timeZone: madrid }

    const before = await getOrganizationDashboard(input)
    operationalSessions.correct('day', studentNeoland.id, 'absent')
    const after = await getOrganizationDashboard(input)

    if (!before.ok || !after.ok) throw new Error('expected a dashboard')
    const [beforeCourse] = before.value.courses
    const [afterCourse] = after.value.courses
    expect(afterCourse.absences.count).toBe(beforeCourse.absences.count! + 1)
    expect(afterCourse.delays.base).toBe(beforeCourse.delays.base! - 1)
  })

  it('reads the detail only of the closed sessions of the period', async () => {
    const { getOrganizationDashboard, operationalSessions } = setup({
      people: [adminNeoland, studentNeoland],
      courses: [courseNeoland],
      sessions: [
        stored(courseNeoland.id, 'open', '2026-12-04T09:00:00Z', 'open', 1),
        stored(
          courseNeoland.id,
          'closing',
          '2026-12-05T09:00:00Z',
          'closing',
          1,
        ),
        stored(
          courseNeoland.id,
          'closed',
          '2026-12-06T09:00:00Z',
          'closed',
          1,
          [[studentNeoland.id, 'present']],
        ),
        stored(courseNeoland.id, 'old', '2026-11-06T09:00:00Z', 'closed', 1, [
          [studentNeoland.id, 'absent'],
        ]),
      ],
    })

    const result = await getOrganizationDashboard({
      actorEmail: adminNeoland.email,
      today,
      timeZone: madrid,
    })

    expect(operationalSessions.readCount.detail).toBe(1)
    if (!result.ok) throw new Error('expected a dashboard')
    expect(result.value.pending).toEqual([{ kind: 'openSessions', count: 2 }])
  })

  it('returns an empty summary for an organization without courses', async () => {
    const { getOrganizationDashboard } = setup({
      people: [adminNeoland],
      courses: [],
      sessions: [],
    })

    const result = await getOrganizationDashboard({
      actorEmail: adminNeoland.email,
      today,
      timeZone: madrid,
    })

    expect(result.ok && result.value.courses).toEqual([])
    expect(result.ok && result.value.students).toEqual([])
    expect(result.ok && result.value.reviewStudentCount).toBe(0)
  })

  it.each([
    ['an unknown email', 'nadie@atempo.test'],
    ['a student', studentNeoland.email],
    ['an administrator still invited', pendingAdmin.email],
  ])('refuses %s with FORBIDDEN', async (_label, actorEmail) => {
    const { getOrganizationDashboard } = setup({
      people: [adminNeoland, pendingAdmin, studentNeoland],
      courses: [courseNeoland],
      sessions: [],
    })

    const result = await getOrganizationDashboard({
      actorEmail,
      today,
      timeZone: madrid,
    })

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(AppError)
      expect(result.error.code).toBe('FORBIDDEN')
    }
  })

  it('refuses an administrator whose organization no longer exists', async () => {
    const getOrganizationDashboard = createGetOrganizationDashboard({
      organizations: organizationsFrom(),
      persons: new InMemoryPersonRepository([adminNeoland], [neoland]),
      planning: new InMemoryPlanningRepository([courseNeoland]),
      operationalSessions: operationalStore([]),
    })

    const result = await getOrganizationDashboard({
      actorEmail: adminNeoland.email,
      today,
      timeZone: madrid,
    })

    expect(result.ok ? null : result.error.code).toBe('FORBIDDEN')
  })

  it('refuses a time zone that is not IANA with VALIDATION', async () => {
    const { getOrganizationDashboard } = setup({
      people: [adminNeoland],
      courses: [courseNeoland],
      sessions: [],
    })

    const result = await getOrganizationDashboard({
      actorEmail: adminNeoland.email,
      today,
      timeZone: 'Mars/Olympus',
    })

    expect(result.ok ? null : result.error.code).toBe('VALIDATION')
  })

  it('returns the store error as it comes, without a partial summary', async () => {
    const failure = new AppError(
      'PERSISTENCE',
      'El servicio de asistencia no está disponible.',
      undefined,
      'SQLITE_API_REQUEST_FAILED',
    )
    const getOrganizationDashboard = createGetOrganizationDashboard({
      organizations: organizationsFrom(neoland),
      persons: new InMemoryPersonRepository([adminNeoland], [neoland]),
      planning: new InMemoryPlanningRepository([courseNeoland]),
      operationalSessions: {
        listSessionsByCourse: async () => err(failure),
        findSessionWithAttendances: async () => ok(null),
      },
    })

    const result = await getOrganizationDashboard({
      actorEmail: adminNeoland.email,
      today,
      timeZone: madrid,
    })

    expect(result).toEqual({ ok: false, error: failure })
  })

  it('omits a session that disappeared after it was listed', async () => {
    const getOrganizationDashboard = createGetOrganizationDashboard({
      organizations: organizationsFrom(neoland),
      persons: new InMemoryPersonRepository([adminNeoland], [neoland]),
      planning: new InMemoryPlanningRepository([courseNeoland]),
      operationalSessions: {
        listSessionsByCourse: async () =>
          ok([
            {
              id: 'gone',
              courseId: courseNeoland.id,
              startsAt: '2026-12-02T09:00:00Z',
              status: 'closed',
              expectedCount: 1,
            },
          ]),
        findSessionWithAttendances: async () => ok(null),
      },
    })

    const result = await getOrganizationDashboard({
      actorEmail: adminNeoland.email,
      today,
      timeZone: madrid,
    })

    expect(result.ok && result.value.courses[0].absences).toEqual({
      count: 0,
      base: 0,
      percentage: null,
    })
  })
})
