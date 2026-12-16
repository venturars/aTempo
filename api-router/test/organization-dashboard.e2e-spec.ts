import { INestApplication, UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
  AppError,
  err,
  ok,
  createSdk,
  type OperationalAttendanceStatus,
  type OperationalSession,
  type OperationalSessionRepository,
  type OrganizationDashboard,
  type Sdk,
} from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { IdentityProvider } from '../src/auth/identity-provider'
import { configureApp } from '../src/configure-app'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'

const adminEmail = 'admin@atempo.test'
const auth = { Authorization: 'Bearer admin-token' }

const summary: OrganizationDashboard = {
  organization: 'Neoland',
  period: { from: '2026-12-01', to: '2026-12-31' },
  profile: {
    name: 'Ventura Rodríguez',
    initials: 'VR',
    role: 'organization.roles.administration',
  },
  reviewStudentCount: 0,
  provisional: false,
  courses: [],
  students: [],
  pending: [{ kind: 'openSessions', count: 0 }],
  quality: [{ key: 'organization.quality.noClosedSessions' }],
}

// Identidad falsa: el router no habla con Auth0 en estas pruebas.
const identity = {
  verifyAccessToken: jest.fn(async (token: string) => {
    if (token === 'admin-token') {
      return { email: adminEmail, emailVerified: true }
    }
    if (token === 'unverified-admin-token') {
      return { email: adminEmail, emailVerified: false }
    }
    if (token === 'stranger-token') {
      return { email: 'nadie@atempo.test', emailVerified: true }
    }
    throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
  }),
}

describe('Organization dashboard HTTP (e2e)', () => {
  let app: INestApplication<App>
  let sdk: Sdk

  beforeEach(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(IdentityProvider)
      .useValue(identity)
      .compile()

    app = moduleFixture.createNestApplication<INestApplication<App>>()
    configureApp(app)
    await app.init()
    sdk = app.get<Sdk>(ATEMPO_SDK)
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await app.close()
  })

  const path = '/organization/dashboard?time_zone=Europe%2FMadrid'

  it('rejects requests without credentials', async () => {
    await request(app.getHttpServer())
      .get(path)
      .expect(401)
      .expect(({ body }) => expect(body.code).toBe('UNAUTHENTICATED'))
  })

  it('rejects a token the identity provider does not accept', async () => {
    await request(app.getHttpServer())
      .get(path)
      .set({ Authorization: 'Bearer expired-token' })
      .expect(401)
      .expect(({ body }) => expect(body.code).toBe('INVALID_TOKEN'))
  })

  it('refuses a token whose email is not an active administrator, without data', async () => {
    await request(app.getHttpServer())
      .get(path)
      .set({ Authorization: 'Bearer stranger-token' })
      .expect(403)
      .expect(({ body }) => {
        expect(body.code).toBe('FORBIDDEN')
        expect(body).not.toHaveProperty('organization')
      })
  })

  it.each([
    ['Authorization', 'Bearer unverified-admin-token'],
    ['Cookie', 'atempo_access=unverified-admin-token'],
  ])(
    'rejects an unverified administrator through %s before reading the dashboard',
    async (header, value) => {
      const dashboard = jest
        .spyOn(sdk, 'getOrganizationDashboard')
        .mockResolvedValue(ok(summary))

      await request(app.getHttpServer())
        .get(path)
        .set(header, value)
        .expect(403)
        .expect(({ body }) => expect(body.code).toBe('FORBIDDEN'))

      expect(dashboard).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['no time zone', '/organization/dashboard'],
    ['an empty time zone', '/organization/dashboard?time_zone='],
    [
      'a time zone that is not IANA',
      '/organization/dashboard?time_zone=Mars%2FOlympus',
    ],
    [
      'another parameter next to the time zone',
      '/organization/dashboard?time_zone=Europe%2FMadrid&organization_id=00000000-0000-4000-8000-000000000001',
    ],
  ])('rejects a query with %s with 400', async (_label, url) => {
    const dashboard = jest.spyOn(sdk, 'getOrganizationDashboard')

    await request(app.getHttpServer()).get(url).set(auth).expect(400)

    expect(dashboard).not.toHaveBeenCalled()
  })

  it('passes the requester email and the civil date of the time zone to the use case', async () => {
    const dashboard = jest
      .spyOn(sdk, 'getOrganizationDashboard')
      .mockResolvedValue(ok(summary))

    await request(app.getHttpServer()).get(path).set(auth).expect(200)

    expect(dashboard).toHaveBeenCalledTimes(1)
    expect(dashboard).toHaveBeenCalledWith({
      actorEmail: adminEmail,
      today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      timeZone: 'Europe/Madrid',
    })
  })

  it('answers the summary with Cache-Control no-store', async () => {
    jest.spyOn(sdk, 'getOrganizationDashboard').mockResolvedValue(ok(summary))

    const response = await request(app.getHttpServer())
      .get(path)
      .set(auth)
      .expect(200)

    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.body).toEqual(summary)
  })

  it('answers 503 SERVICE_UNAVAILABLE when the operational store fails, without a partial summary', async () => {
    jest
      .spyOn(sdk, 'getOrganizationDashboard')
      .mockResolvedValue(
        err(
          new AppError(
            'PERSISTENCE',
            'El servicio de asistencia no está disponible.',
            undefined,
            'SQLITE_API_REQUEST_FAILED',
          ),
        ),
      )

    await request(app.getHttpServer())
      .get(path)
      .set(auth)
      .expect(503)
      .expect(({ body }) => {
        expect(body.code).toBe('SERVICE_UNAVAILABLE')
        expect(body).not.toHaveProperty('courses')
        expect(body).not.toHaveProperty('students')
      })
  })

  it('answers 503 POSTGRES_API_UNAVAILABLE when the directory fails', async () => {
    jest
      .spyOn(sdk, 'getOrganizationDashboard')
      .mockResolvedValue(
        err(new AppError('PERSISTENCE', 'El directorio no está disponible.')),
      )

    await request(app.getHttpServer())
      .get(path)
      .set(auth)
      .expect(503)
      .expect(({ body }) => expect(body.code).toBe('POSTGRES_API_UNAVAILABLE'))
  })
})

// Recorrido real: router → createSdk → caso de uso → repositorio operativo.
// Solo se sustituyen la identidad y la API operativa (en memoria).
describe('Organization dashboard HTTP with the real SDK (e2e)', () => {
  let app: INestApplication<App>

  const now = new Date()
  const startsAt = new Date(now.getTime() - 60_000).toISOString()
  const path = '/organization/dashboard?time_zone=UTC'

  type Seeded = {
    adminEmail: string
    courseId: string
    studentId: string
  }

  // Cada organización recibe su administradora, un profesor, un alumno y un curso.
  async function seedOrganization(
    sdk: ReturnType<typeof createSdk>,
    data: {
      name: string
      taxId: string
      email: string
      document: string
      teacherDocument: string
      studentDocument: string
      courseName?: string
    },
  ): Promise<Seeded> {
    const created = await sdk.createOrganization({
      name: data.name,
      taxId: data.taxId,
      firstName: 'Admin',
      lastName: data.name,
      identificationDocument: data.document,
      email: data.email,
    })
    if (!created.ok) throw created.error
    const organizationId = created.value.organization.id
    const teacher = await sdk.invitePerson({
      organizationId,
      firstName: 'Profe',
      lastName: data.name,
      identificationDocument: data.teacherDocument,
      email: `profe-${data.email}`,
      role: 'teacher',
    })
    const student = await sdk.invitePerson({
      organizationId,
      firstName: 'Alumno',
      lastName: data.name,
      identificationDocument: data.studentDocument,
      email: `alumno-${data.email}`,
      role: 'student',
    })
    if (!teacher.ok) throw teacher.error
    if (!student.ok) throw student.error
    if (data.courseName === undefined) {
      return {
        adminEmail: data.email,
        courseId: '',
        studentId: student.value.id,
      }
    }
    const course = await sdk.createPlanningCourse({
      organizationId,
      actorEmail: data.email,
      name: data.courseName,
      teacherId: teacher.value.id,
      studentIds: [student.value.id],
    })
    if (!course.ok) throw course.error
    return {
      adminEmail: data.email,
      courseId: course.value.id,
      studentId: student.value.id,
    }
  }

  async function startRouter(
    sessions: OperationalSessionRepository,
    seed: (sdk: ReturnType<typeof createSdk>) => Promise<Seeded[]>,
  ) {
    const sdk = createSdk({ operationalSessions: sessions })
    const seeded = await seed(sdk)
    const emailByToken = new Map(
      seeded.map((item, index) => [`admin-${index}`, item.adminEmail]),
    )
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ATEMPO_SDK)
      .useValue(sdk)
      .overrideProvider(IdentityProvider)
      .useValue({
        verifyAccessToken: async (token: string) => ({
          email: emailByToken.get(token) ?? 'nadie@atempo.test',
          emailVerified: true,
        }),
      })
      .compile()
    app = moduleFixture.createNestApplication<INestApplication<App>>()
    configureApp(app)
    await app.init()
    return seeded
  }

  const neoland = {
    name: 'Neoland',
    taxId: 'B87654321',
    email: 'admin@neoland.test',
    document: '12345678A',
    teacherDocument: '11111111H',
    studentDocument: '22222222J',
    courseName: 'Curso de Neoland',
  }
  const academy = {
    name: 'Academia Sur',
    taxId: 'A12345674',
    email: 'admin@academia.test',
    document: '33333333P',
    teacherDocument: '44444444A',
    studentDocument: '55555555K',
    courseName: 'Curso de Academia Sur',
  }

  afterEach(async () => {
    await app.close()
  })

  it('returns only the requester organization records', async () => {
    const sessions: StoredSession[] = []
    const [first, second] = await startRouter(
      memorySessions(sessions),
      async (sdk) => {
        const seeded = [
          await seedOrganization(sdk, neoland),
          await seedOrganization(sdk, academy),
        ]
        sessions.push(
          closedSession('sesion-1', seeded[0], startsAt, 'absent'),
          closedSession('sesion-2', seeded[1], startsAt, 'present'),
        )
        return seeded
      },
    )

    const { body } = await request(app.getHttpServer())
      .get(path)
      .set({ Authorization: 'Bearer admin-0' })
      .expect(200)

    expect(body.organization).toBe('Neoland')
    expect(body.courses).toHaveLength(1)
    expect(body.courses[0]).toMatchObject({
      id: first.courseId,
      name: 'Curso de Neoland',
      absences: { count: 1, base: 1, percentage: 100 },
    })
    const text = JSON.stringify(body)
    expect(text).not.toContain(second.courseId)
    expect(text).not.toContain(second.studentId)
    expect(text).not.toContain('Academia Sur')
  })

  it('returns an empty organization summary', async () => {
    await startRouter(memorySessions([]), async (sdk) => [
      await seedOrganization(sdk, { ...neoland, courseName: undefined }),
      await seedOrganization(sdk, academy),
    ])
    const { body: empty } = await request(app.getHttpServer())
      .get(path)
      .set({ Authorization: 'Bearer admin-0' })
      .expect(200)

    expect(empty.organization).toBe('Neoland')
    expect(empty.provisional).toBe(false)
    expect(empty.pending).toEqual([{ kind: 'openSessions', count: 0 }])
    expect(empty.quality).toEqual([
      { key: 'organization.quality.noClosedSessions' },
    ])
    expect(empty.courses).toEqual([])
    expect(JSON.stringify(empty)).not.toContain('Curso de Academia Sur')
  })
})

type StoredSession = {
  session: OperationalSession
  attendances: { studentId: string; status: OperationalAttendanceStatus }[]
}

function closedSession(
  id: string,
  seeded: { courseId: string; studentId: string },
  startsAt: string,
  status: OperationalAttendanceStatus,
): StoredSession {
  return {
    session: {
      id,
      courseId: seeded.courseId,
      startsAt,
      status: 'closed',
      expectedCount: 1,
    },
    attendances: [{ studentId: seeded.studentId, status }],
  }
}

// API operativa en memoria: lee el estado actual de `sessions`.
function memorySessions(
  sessions: StoredSession[],
): OperationalSessionRepository {
  return {
    async listSessionsByCourse(courseId) {
      return ok(
        sessions
          .filter(({ session }) => session.courseId === courseId)
          .map(({ session }) => session),
      )
    },
    async findSessionWithAttendances(sessionId) {
      const found = sessions.find(({ session }) => session.id === sessionId)
      return ok(
        found
          ? { session: found.session, attendances: found.attendances }
          : null,
      )
    },
  }
}
