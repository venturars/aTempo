import { INestApplication, Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'

describe('Sin DATABASE_URL (e2e)', () => {
  let app: INestApplication<App>
  let logged: jest.SpyInstance
  const previousDatabaseUrl = process.env.DATABASE_URL

  beforeAll(async () => {
    delete process.env.DATABASE_URL
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile()
    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  })

  beforeEach(() => {
    logged = jest.spyOn(Logger.prototype, 'error').mockImplementation()
  })

  afterAll(async () => {
    await app?.close()
    jest.restoreAllMocks()
    if (previousDatabaseUrl !== undefined) {
      process.env.DATABASE_URL = previousDatabaseUrl
    }
  })

  it.each([
    '/course',
    '/person',
    '/organization',
    '/person-role',
    '/person-course',
    '/health',
  ])('GET %s responde 503 y registra qué falta', async (path) => {
    await request(app.getHttpServer()).get(path).expect(503)

    expect(JSON.stringify(logged.mock.calls)).toContain(
      'postgres.DATABASE_URL.missing_env',
    )
  })

  it('POST /person-role responde 503 y registra qué falta', async () => {
    await request(app.getHttpServer())
      .post('/person-role')
      .send({
        person_id: '8c540e7a-5e8e-4744-9896-e6159dbd0c72',
        role: 'teacher',
      })
      .expect(503)

    expect(JSON.stringify(logged.mock.calls)).toContain(
      'postgres.DATABASE_URL.missing_env',
    )
  })

  const PERSON_ID = '22222222-2222-4222-8222-222222222222'

  it.each([
    [
      'POST /person',
      () =>
        request(app.getHttpServer()).post('/person').send({
          identification_document: '87654321B',
          email: 'grace@example.test',
          first_name: 'Grace',
          last_name: 'Hopper',
        }),
    ],
    [
      'PATCH /person/:id',
      () =>
        request(app.getHttpServer())
          .patch(`/person/${PERSON_ID}`)
          .send({ phone: '+34611111111' }),
    ],
    [
      'DELETE /person/:id',
      () => request(app.getHttpServer()).delete(`/person/${PERSON_ID}`),
    ],
  ])('%s responde 503 y registra qué falta', async (_name, send) => {
    await send().expect(503)

    expect(JSON.stringify(logged.mock.calls)).toContain(
      'postgres.DATABASE_URL.missing_env',
    )
  })

  const ORGANIZATION_ID = '44444444-4444-4444-8444-444444444444'

  it.each([
    [
      'GET /organization/:id',
      () =>
        request(app.getHttpServer()).get(`/organization/${ORGANIZATION_ID}`),
    ],
    [
      'POST /organization',
      () =>
        request(app.getHttpServer())
          .post('/organization')
          .send({
            name: 'Academia Horizonte',
            tax_id: 'B12345678',
            admin: {
              identification_document: '12345678A',
              email: 'ada@example.test',
              first_name: 'Ada',
              last_name: 'López',
            },
          }),
    ],
    [
      'PATCH /organization/:id',
      () =>
        request(app.getHttpServer())
          .patch(`/organization/${ORGANIZATION_ID}`)
          .send({ name: 'Nueva' }),
    ],
    [
      'DELETE /organization/:id',
      () =>
        request(app.getHttpServer()).delete(`/organization/${ORGANIZATION_ID}`),
    ],
  ])('%s responde 503 y registra qué falta', async (_name, send) => {
    await send().expect(503)

    expect(JSON.stringify(logged.mock.calls)).toContain(
      'postgres.DATABASE_URL.missing_env',
    )
  })
})
