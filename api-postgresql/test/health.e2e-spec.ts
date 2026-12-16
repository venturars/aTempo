import { PersistenceError } from '@atempo/errors'
import { INestApplication, Logger } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'
import { DatabaseCheck } from '../src/health/database-check'

describe('Health (e2e)', () => {
  let app: INestApplication<App>

  async function initApp(check: () => Promise<void>): Promise<void> {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DatabaseCheck)
      .useValue({ check })
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  }

  afterEach(async () => {
    await app?.close()
  })

  it('GET /health returns ok when Postgres responds', async () => {
    await initApp(async () => undefined)

    await request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({ status: 'ok', postgres: 'ok' })
  })

  it('GET /health returns 503 when Postgres does not respond', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation()
    await initApp(async () => {
      throw new Error('Falta DATABASE_URL')
    })

    await request(app.getHttpServer())
      .get('/health')
      .expect(503)
      .expect({ status: 'error', postgres: 'error' })
    expect(logged).toHaveBeenCalledWith('Error', expect.any(String))
    logged.mockRestore()
  })

  it('GET /health reconoce una conexión cerrada sin aviso', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation()
    await initApp(async () => {
      throw new PersistenceError('detalle', {
        id: 'postgres.unmapped',
        cause: new Error('Connection terminated unexpectedly'),
      })
    })

    await request(app.getHttpServer())
      .get('/health')
      .expect(503, { status: 'error', postgres: 'error' })
    expect(logged).toHaveBeenCalledWith(
      'postgres.unmapped, causa: Error cierre inesperado',
      expect.any(String),
    )
    logged.mockRestore()
  })
})
