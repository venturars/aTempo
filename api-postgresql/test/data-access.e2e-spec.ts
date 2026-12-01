import { INestApplication, Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'

// Nadie escucha en el puerto 1: el paquete real no puede conectar.
const UNREACHABLE_DATABASE_URL = 'postgres://atempo:secreto@127.0.0.1:1/atempo'

describe('Sin PostgreSQL disponible (e2e)', () => {
  let app: INestApplication<App>
  let logged: jest.SpyInstance
  const previousDatabaseUrl = process.env.DATABASE_URL

  beforeAll(async () => {
    process.env.DATABASE_URL = UNREACHABLE_DATABASE_URL
    delete process.env.POSTGRES_MOCK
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
    // Asignar undefined dejaría la variable con el texto «undefined».
    if (previousDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL
    } else {
      process.env.DATABASE_URL = previousDatabaseUrl
    }
  })

  it.each([
    '/course',
    '/person',
    '/organization',
    '/person-role',
    '/person-course',
  ])(
    'GET %s responde 503 y registra el fallo sin la conexión',
    async (path) => {
      await request(app.getHttpServer()).get(path).expect(503)

      const log = JSON.stringify(logged.mock.calls)
      // La causa (ECONNREFUSED) no se comprueba aquí: dentro de Jest los errores
      // de Node no pasan el instanceof Error del paquete. La cubre
      // domain-error.e2e-spec.ts.
      expect(log).toContain('postgres.unmapped')
      expect(log).not.toContain('secreto')
    },
  )

  it('GET /health responde 503 con su cuerpo y registra el fallo', async () => {
    await request(app.getHttpServer())
      .get('/health')
      .expect(503, { status: 'error', postgres: 'error' })

    const log = JSON.stringify(logged.mock.calls)
    expect(log).toContain('postgres.unmapped')
    expect(log).not.toContain('secreto')
  })
})
