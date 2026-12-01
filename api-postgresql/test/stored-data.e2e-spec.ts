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
  retrieveAllPersons: jest.fn(),
  retrievePersonById: jest.fn(),
  retrieveAllOrganizations: jest.fn(),
  retrieveAllPersonRoles: jest.fn(),
  retrieveAllPersonCourses: jest.fn(),
  closePool: jest.fn(),
}))

describe('Datos guardados que no valen (e2e)', () => {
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
    // Asignar undefined dejaría la variable con el texto «undefined».
    if (previousDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL
    } else {
      process.env.DATABASE_URL = previousDatabaseUrl
    }
  })

  const invalidRow = new ValidationError('course.name debe ser un string', {
    id: 'course.name.string',
  })

  const id = '22222222-2222-4222-8222-222222222222'

  it.each([
    ['/course', 'retrieveAllCourses'],
    [`/course/${id}`, 'retrieveCourseById'],
    ['/person', 'retrieveAllPersons'],
    [`/person/${id}`, 'retrievePersonById'],
    ['/organization', 'retrieveAllOrganizations'],
    ['/person-role', 'retrieveAllPersonRoles'],
    ['/person-course', 'retrieveAllPersonCourses'],
  ] as const)('GET %s responde 503', async (path, read) => {
    jest.mocked(dataAccess[read]).mockRejectedValue(invalidRow)

    await request(app.getHttpServer()).get(path).expect(503)
    expect(dataAccess[read]).toHaveBeenCalled()
  })
})
