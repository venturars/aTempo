import { INestApplication, UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
  AppError,
  err,
  ok,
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
