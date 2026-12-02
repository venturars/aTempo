import {
  ConfigurationError,
  PersistenceError,
  ValidationError,
} from '@atempo/errors'
import { INestApplication, Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'
import { CourseRepository } from '../src/course/course.repository'

describe('Errores de curso (e2e)', () => {
  let app: INestApplication<App>
  let logged: jest.SpyInstance

  async function initAppThatFailsWith(error: unknown): Promise<void> {
    const fail = async (): Promise<never> => {
      throw error
    }
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(CourseRepository)
      .useValue({ retrieveAllCourses: fail })
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  }

  beforeEach(() => {
    logged = jest.spyOn(Logger.prototype, 'error').mockImplementation()
  })

  afterEach(async () => {
    await app?.close()
    jest.restoreAllMocks()
  })

  it('una regla incumplida responde 400 sin el mensaje interno', async () => {
    await initAppThatFailsWith(
      new ValidationError('detalle interno', { id: 'course.end_at.order' }),
    )

    await request(app.getHttpServer())
      .get('/course')
      .expect(400, { message: 'Bad Request', statusCode: 400 })
    expect(logged).not.toHaveBeenCalled()
  })

  it.each([
    new PersistenceError('detalle', {
      id: 'postgres.unmapped',
      cause: Object.assign(new Error('detalle'), { code: 'ECONNREFUSED' }),
    }),
    new ConfigurationError('detalle', {
      id: 'postgres.DATABASE_URL.missing_env',
    }),
  ])('un fallo de la base responde 503 y se registra', async (error) => {
    await initAppThatFailsWith(error)
    const cause = error.cause ? 'Error ECONNREFUSED' : 'desconocida'

    await request(app.getHttpServer())
      .get('/course')
      .expect(503, { message: 'Service Unavailable', statusCode: 503 })
    expect(logged).toHaveBeenCalledWith(
      `${error.id}, causa: ${cause}`,
      expect.any(String),
    )
  })

  function unmappedFailure(causeMessage: string): PersistenceError {
    return new PersistenceError('detalle', {
      id: 'postgres.unmapped',
      cause: new Error(causeMessage),
    })
  }

  it('una conexión cerrada sin aviso se reconoce en el registro', async () => {
    await initAppThatFailsWith(
      unmappedFailure('Connection terminated unexpectedly'),
    )

    await request(app.getHttpServer())
      .get('/course')
      .expect(503, { message: 'Service Unavailable', statusCode: 503 })
    expect(logged).toHaveBeenCalledWith(
      'postgres.unmapped, causa: Error cierre inesperado',
      expect.any(String),
    )
  })

  it.each([
    'postgres://atempo:secreto@db:5432/atempo',
    'Connection terminated unexpectedly: secreto',
  ])('otro error sin código registra solo su tipo', async (message) => {
    await initAppThatFailsWith(unmappedFailure(message))

    await request(app.getHttpServer()).get('/course').expect(503)
    expect(logged).toHaveBeenCalledWith(
      'postgres.unmapped, causa: Error',
      expect.any(String),
    )
    expect(JSON.stringify(logged.mock.calls)).not.toContain('secreto')
  })

  it('un fallo inesperado responde 503 y no registra su mensaje', async () => {
    await initAppThatFailsWith(new TypeError('alumno@atempo.test'))

    await request(app.getHttpServer()).get('/course').expect(503)
    expect(logged).toHaveBeenCalledWith('TypeError', expect.any(String))
    expect(JSON.stringify(logged.mock.calls)).not.toContain('@atempo.test')
  })

  it('un cuerpo que no es JSON sigue respondiendo 400', async () => {
    await initAppThatFailsWith(new Error('no se usa'))

    await request(app.getHttpServer())
      .post('/course')
      .set('Content-Type', 'application/json')
      .send('{"name":')
      .expect(400)
  })
})
