import { asEmail } from './email'
import { asIdentificationDocument, asTaxId } from './identifier'
import type {
  OperationalAttendanceStatus,
  OperationalSessionStatus,
  OperationalSessionWithAttendances,
} from './operational-session-repository'
import {
  composeOrganizationDashboard,
  parseTimeZone,
  type OrganizationDashboard,
} from './organization-dashboard'
import type { Organization } from './organization'
import type { OrganizationPerson } from './person'
import type { PlanningCourse } from './planning'
import { asUuid, type DateOnly, type Uuid } from './scalars'
import { asNonEmptyText } from './text'

const organizationId = uuid(1)
const today = '2026-12-14' as DateOnly
const madrid = 'Europe/Madrid'

const organization: Organization = {
  id: organizationId,
  name: asNonEmptyText('Neoland'),
  taxId: asTaxId('B87654321'),
}

function uuid(sequence: number): Uuid {
  return asUuid(`00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`)
}

function person(
  sequence: number,
  firstName: string,
  lastName: string,
  roles: OrganizationPerson['roles'],
): OrganizationPerson {
  return {
    id: uuid(sequence),
    organizationId,
    identificationDocument: asIdentificationDocument(`1234${sequence}X`),
    email: asEmail(`persona${sequence}@atempo.test`),
    firstName: asNonEmptyText(firstName),
    lastName: asNonEmptyText(lastName),
    birthDate: null,
    phone: null,
    invitationStatus: 'active',
    roles: roles.map((role) => role),
  }
}

const admin = person(10, 'Ventura', 'Rodríguez', ['organization_admin'])
const teacher = person(11, 'Marta', 'Ruiz', ['teacher'])
const ada = person(20, 'Ada', 'López', ['student'])
const victor = person(21, 'Víctor', 'García', ['student'])
const lucia = person(22, 'Lucía', 'Pérez', ['student'])

function course(sequence: number, name: string): PlanningCourse {
  return {
    id: uuid(sequence),
    organizationId,
    name: asNonEmptyText(name),
    teacherId: teacher.id,
    studentIds: [],
    version: 1,
  }
}

const english = course(100, 'Inglés B1')
const maths = course(101, 'Matemáticas')

function session(
  courseId: string,
  id: string,
  startsAt: string,
  status: OperationalSessionStatus,
  expectedCount: number | null,
  marks: [string, OperationalAttendanceStatus][] = [],
): OperationalSessionWithAttendances {
  return {
    session: { id, courseId, startsAt, status, expectedCount },
    attendances: marks.map(([studentId, status]) => ({ studentId, status })),
  }
}

function day(numberOfDay: number): string {
  return `2026-12-${String(numberOfDay).padStart(2, '0')}T09:00:00Z`
}

function compose(
  overrides: Partial<Parameters<typeof composeOrganizationDashboard>[0]> = {},
): OrganizationDashboard {
  return composeOrganizationDashboard({
    organization,
    profile: admin,
    people: [admin, teacher, ada, victor, lucia],
    courses: [english],
    sessions: [],
    today,
    timeZone: madrid,
    ...overrides,
  })
}

describe('composeOrganizationDashboard', () => {
  it('names the organization and the requester with the administration role', () => {
    const dashboard = compose()

    expect(dashboard.organization).toBe('Neoland')
    expect(dashboard.profile).toEqual({
      name: 'Ventura Rodríguez',
      initials: 'VR',
      role: 'organization.roles.administration',
    })
    expect(dashboard.provisional).toBe(false)
  })

  it('covers the natural month of the current day with its first and last day', () => {
    expect(compose().period).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(compose({ today: '2028-02-10' as DateOnly }).period).toEqual({
      from: '2028-02-01',
      to: '2028-02-29',
    })
  })

  it('returns an empty summary for an organization without courses', () => {
    const dashboard = compose({ courses: [], people: [admin] })

    expect(dashboard.courses).toEqual([])
    expect(dashboard.students).toEqual([])
    expect(dashboard.reviewStudentCount).toBe(0)
    expect(dashboard.pending).toEqual([{ kind: 'openSessions', count: 0 }])
    expect(dashboard.quality).toEqual([
      { key: 'organization.quality.noClosedSessions' },
    ])
  })

  it('joins the names of the course teachers', () => {
    const coTaught = { ...english, teacherIds: [teacher.id, admin.id] }

    const [summary] = compose({ courses: [coTaught] }).courses

    expect(summary.teacher).toBe('Marta Ruiz, Ventura Rodríguez')
  })

  it('lists the courses of the organization sorted by name', () => {
    const dashboard = compose({ courses: [maths, english] })

    expect(dashboard.courses.map(({ name }) => name)).toEqual([
      'Inglés B1',
      'Matemáticas',
    ])
  })

  it('counts only closed sessions of the period', () => {
    const dashboard = compose({
      sessions: [
        session(english.id, 'open-now', day(10), 'open', 2),
        session(english.id, 'closing-now', day(11), 'closing', 2),
        session(english.id, 'closed-now', day(12), 'closed', 2, [
          [ada.id, 'absent'],
          [victor.id, 'present'],
        ]),
        session(
          english.id,
          'closed-last-month',
          '2026-11-20T09:00:00Z',
          'closed',
          2,
          [[ada.id, 'absent']],
        ),
        session(
          english.id,
          'open-last-month',
          '2026-11-21T09:00:00Z',
          'open',
          2,
        ),
      ],
    })

    const [summary] = dashboard.courses
    expect(summary.absences).toEqual({ count: 1, base: 2, percentage: 50 })
    expect(dashboard.pending).toEqual([{ kind: 'openSessions', count: 2 }])
    expect(dashboard.quality).toEqual([
      {
        key: 'organization.quality.closedSessionsOnly',
        values: { count: 2 },
      },
    ])
  })

  it('places sessions by date in the time zone', () => {
    // 23:30 UTC del 31 de diciembre son las 00:30 del 1 de enero en Madrid.
    const lateNewYearsEve = session(
      english.id,
      'new-year',
      '2026-12-31T23:30:00Z',
      'closed',
      null,
      [[ada.id, 'present']],
    )

    const inUtc = compose({ sessions: [lateNewYearsEve], timeZone: 'UTC' })
    const inMadrid = compose({ sessions: [lateNewYearsEve], timeZone: madrid })

    expect(inUtc.courses[0].delays).toEqual({
      count: 0,
      base: 1,
      percentage: 0,
    })
    expect(inMadrid.courses[0].delays).toEqual({
      count: 0,
      base: 0,
      percentage: null,
    })
  })

  it('reports absences and delays with one decimal of percentage', () => {
    const dashboard = compose({
      sessions: [
        session(english.id, 'first', day(2), 'closed', 3, [
          [ada.id, 'absent'],
          [victor.id, 'present_late'],
          [lucia.id, 'present'],
        ]),
      ],
    })

    const [summary] = dashboard.courses
    expect(summary.absences).toEqual({ count: 1, base: 3, percentage: 33.3 })
    expect(summary.delays).toEqual({ count: 1, base: 2, percentage: 50 })
  })

  it('treats a course without closed sessions as an unknown base of zero', () => {
    const [summary] = compose({ courses: [english] }).courses

    expect(summary.absences).toEqual({ count: 0, base: 0, percentage: null })
    expect(summary.delays).toEqual({ count: 0, base: 0, percentage: null })
  })

  it('reports zero absences with a known base as a zero percentage', () => {
    const dashboard = compose({
      sessions: [
        session(english.id, 'clean', day(3), 'closed', 2, [
          [ada.id, 'present'],
          [victor.id, 'present'],
        ]),
      ],
    })

    expect(dashboard.courses[0].absences).toEqual({
      count: 0,
      base: 2,
      percentage: 0,
    })
  })

  it('keeps unknown metrics apart from zero when records are missing or expected_count is null', () => {
    const dashboard = compose({
      courses: [english, maths],
      sessions: [
        // Menos registros que expected_count: las ausencias son desconocidas.
        session(english.id, 'missing', day(2), 'closed', 3, [
          [ada.id, 'absent'],
          [victor.id, 'present_late'],
        ]),
        // Sin expected_count: las ausencias son desconocidas.
        session(maths.id, 'no-expected', day(3), 'closed', null, [
          [ada.id, 'present'],
        ]),
      ],
    })

    const [englishSummary, mathsSummary] = dashboard.courses
    expect(englishSummary.absences).toEqual({
      count: null,
      base: null,
      percentage: null,
    })
    expect(englishSummary.delays).toEqual({
      count: 1,
      base: 1,
      percentage: 100,
    })
    expect(mathsSummary.absences).toEqual({
      count: null,
      base: null,
      percentage: null,
    })
    expect(dashboard.quality.map(({ key }) => key)).toEqual([
      'organization.quality.closedSessionsOnly',
      'organization.quality.missingRecords',
      'organization.quality.unknownBase',
    ])
  })

  it('never returns NaN or Infinity in a metric', () => {
    const dashboard = compose({
      sessions: [session(english.id, 'empty', day(4), 'closed', 0)],
    })

    const metrics = dashboard.courses.flatMap(({ absences, delays }) => [
      absences,
      delays,
    ])
    for (const metric of metrics) {
      for (const value of Object.values(metric)) {
        expect(Number.isFinite(value) || value === null).toBe(true)
      }
    }
  })

  it('lists each review student once with its patterns', () => {
    const sessions = [1, 2, 3, 4, 5, 6].map((numberOfDay) =>
      session(
        english.id,
        `english-${numberOfDay}`,
        day(numberOfDay),
        'closed',
        null,
        [
          [
            ada.id,
            numberOfDay === 5 || numberOfDay === 4 || numberOfDay === 2
              ? 'absent'
              : 'present',
          ],
          [
            victor.id,
            [6, 5, 3, 1].includes(numberOfDay) ? 'present_late' : 'present',
          ],
          [lucia.id, numberOfDay >= 4 ? 'absent' : 'present'],
        ],
      ),
    )
    const mathsSessions = [1, 2, 3, 4, 5, 6].map((numberOfDay) =>
      session(
        maths.id,
        `maths-${numberOfDay}`,
        day(numberOfDay),
        'closed',
        null,
        [
          [
            lucia.id,
            [6, 5, 3, 1].includes(numberOfDay) ? 'present_late' : 'present',
          ],
        ],
      ),
    )

    const dashboard = compose({
      courses: [english, maths],
      sessions: [...sessions, ...mathsSessions],
    })

    expect(dashboard.reviewStudentCount).toBe(3)
    expect(dashboard.students.map(({ name }) => name)).toEqual([
      'Ada López',
      'Lucía Pérez',
      'Víctor García',
    ])
    const [adaReview, luciaReview, victorReview] = dashboard.students
    expect(adaReview.patterns).toEqual([
      { kind: 'absence', count: 3, sessions: 5 },
    ])
    expect(adaReview.course).toBe('Inglés B1')
    expect(victorReview.patterns).toEqual([
      { kind: 'delay', count: 4, sessions: 6 },
    ])
    expect(luciaReview.course).toBe('Inglés B1, Matemáticas')
    expect(luciaReview.patterns).toEqual([
      { kind: 'absence', count: 3, sessions: 5 },
      { kind: 'delay', count: 4, sessions: 6 },
    ])
  })

  it('keeps a student seen in the metrics out of the review list when no directory person matches', () => {
    const dashboard = compose({
      sessions: [
        session(english.id, 'unknown', day(2), 'closed', 1, [
          ['unknown-student', 'absent'],
        ]),
      ],
    })

    expect(dashboard.students).toEqual([])
    expect(dashboard.courses[0].absences).toEqual({
      count: 1,
      base: 1,
      percentage: 100,
    })
  })

  it('keeps the first course by name when two courses tie on the highest count of a pattern', () => {
    // Inglés B1 tiene 5 sesiones con 3 ausencias; Matemáticas, 3 sesiones con 3.
    const englishSessions = [1, 2, 3, 4, 5].map((numberOfDay) =>
      session(
        english.id,
        `en-${numberOfDay}`,
        day(numberOfDay),
        'closed',
        null,
        [[ada.id, [5, 4, 2].includes(numberOfDay) ? 'absent' : 'present']],
      ),
    )
    const mathsSessions = [1, 2, 3].map((numberOfDay) =>
      session(maths.id, `ma-${numberOfDay}`, day(numberOfDay), 'closed', null, [
        [ada.id, 'absent'],
      ]),
    )

    const dashboard = compose({
      courses: [maths, english],
      sessions: [...englishSessions, ...mathsSessions],
    })

    const [adaReview] = dashboard.students
    expect(adaReview.patterns).toEqual([
      { kind: 'absence', count: 3, sessions: 5 },
    ])
  })

  it('reports the pending open sessions even when there are none', () => {
    expect(compose().pending).toEqual([{ kind: 'openSessions', count: 0 }])
  })

  it('keeps justified absences at zero and the provisional flags false, a notice alone is no review pattern', () => {
    const dashboard = compose({
      sessions: [
        session(english.id, 'first', day(2), 'closed', 1, [
          [ada.id, 'notified_absence'],
        ]),
      ],
    })

    expect(dashboard.courses[0].justifiedAbsences).toBe(0)
    expect(dashboard.courses[0].provisional).toBe(false)
    expect(dashboard.students).toEqual([])
    expect(dashboard.provisional).toBe(false)
  })

  it('reports only the open-session note when every metric is known and all records are present', () => {
    const dashboard = compose({
      sessions: [
        session(english.id, 'complete', day(2), 'closed', 1, [
          [ada.id, 'present'],
        ]),
      ],
    })

    expect(dashboard.quality).toEqual([
      {
        key: 'organization.quality.closedSessionsOnly',
        values: { count: 0 },
      },
    ])
  })
})

describe('parseTimeZone', () => {
  it('accepts an IANA time zone', () => {
    expect(parseTimeZone('Europe/Madrid')).toEqual({
      ok: true,
      value: 'Europe/Madrid',
    })
  })

  it('rejects a time zone that is not IANA', () => {
    const result = parseTimeZone('Mars/Olympus')

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('VALIDATION')
  })
})
