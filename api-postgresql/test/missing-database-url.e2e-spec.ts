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

  it.each([
    [
      'post',
      '/person-role',
      { person_id: '8c540e7a-5e8e-4744-9896-e6159dbd0c72', role: 'teacher' },
    ],
    [
      'delete',
      '/person-role/8c540e7a-5e8e-4744-9896-e6159dbd0c72/teacher',
      undefined,
    ],
  ] as const)(
    '%s %s responde 503 y registra qué falta',
    async (method, path, body) => {
      await request(app.getHttpServer())[method](path).send(body).expect(503)

      expect(JSON.stringify(logged.mock.calls)).toContain(
        'postgres.DATABASE_URL.missing_env',
      )
    },
  )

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
})
