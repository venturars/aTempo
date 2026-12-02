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
})
