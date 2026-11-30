import * as dataAccess from '@atempo/data-access-postgres'
import { ValidationError } from '@atempo/errors'
import { INestApplication, Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'

jest.mock('@atempo/data-access-postgres', () => ({
  retrieveAllCourses: jest.fn(),
  retrieveCourseById: jest.fn(),
  closePool: jest.fn(),
}))

describe('Course con datos guardados que no valen (e2e)', () => {
  let app: INestApplication<App>
  const previousDatabaseUrl = process.env.DATABASE_URL

  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgres://no-se-usa'
    delete process.env.POSTGRES_MOCK
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile()
    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
    jest.spyOn(Logger.prototype, 'error').mockImplementation()
  })

  afterAll(async () => {
    await app?.close()
    jest.restoreAllMocks()
    process.env.DATABASE_URL = previousDatabaseUrl
  })

  const invalidRow = new ValidationError('course.name debe ser un string', {
    id: 'course.name.string',
  })

  it('GET /course responde 503', async () => {
    jest.mocked(dataAccess.retrieveAllCourses).mockRejectedValue(invalidRow)

    await request(app.getHttpServer()).get('/course').expect(503)
  })

  it('GET /course/:id responde 503', async () => {
    jest.mocked(dataAccess.retrieveCourseById).mockRejectedValue(invalidRow)

    await request(app.getHttpServer())
      .get('/course/22222222-2222-4222-8222-222222222222')
      .expect(503)
  })
})
