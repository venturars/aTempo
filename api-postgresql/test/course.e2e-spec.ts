import { ConflictError, NotFoundError } from '@atempo/errors'
import { INestApplication } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'
import { CourseRecord, CourseRepository } from '../src/course/course.repository'

const SAMPLE_COURSE: CourseRecord = {
  id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  organization_id: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
  name: 'Inglés B1',
  acronym: 'B1',
  start_at: '2026-09-01T08:00:00.000Z',
  end_at: '2027-06-30T17:00:00.000Z',
  contract_address: '0x5fbdb2315678afecb367f032d93f642f64180aa3',
}
const UNKNOWN_COURSE_ID = '22222222-2222-2222-2222-222222222222'
const newCourseBody = {
  organization_id: SAMPLE_COURSE.organization_id,
  name: 'Francés A2',
  acronym: 'A2',
  start_at: '2026-01-01T09:00:00.000Z',
  end_at: '2026-06-30T18:00:00.000Z',
  contract_address: '0x0000000000000000000000000000000000000001',
}

describe('Course (e2e)', () => {
  let app: INestApplication<App>

  async function initApp(
    courses: Partial<CourseRepository> = {},
  ): Promise<void> {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(CourseRepository)
      .useValue(courses)
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  }

  afterEach(async () => {
    await app?.close()
  })

  it('GET /course returns rows from the query layer', async () => {
    const rows: CourseRecord[] = [
      {
        id: '22222222-2222-2222-2222-222222222222',
        organization_id: '11111111-1111-1111-1111-111111111111',
        name: 'Curso de prueba',
        acronym: 'CP',
        start_at: '2026-09-01T08:00:00.000Z',
        end_at: '2027-06-30T17:00:00.000Z',
        contract_address: '0x5fbdb2315678afecb367f032d93f642f64180aa3',
      },
    ]

    await initApp({ retrieveAllCourses: async () => rows })

    await request(app.getHttpServer()).get('/course').expect(200).expect(rows)
  })

  it('GET /course returns an empty array when there are no rows', async () => {
    await initApp({ retrieveAllCourses: async () => [] })

    await request(app.getHttpServer()).get('/course').expect(200).expect([])
  })

  it('GET /course returns 503 when PostgreSQL fails', async () => {
    await initApp({
      retrieveAllCourses: async () => {
        throw new Error('connection refused')
      },
    })

    await request(app.getHttpServer()).get('/course').expect(503)
  })

  it('creates, reads, patches and deletes a course', async () => {
    const created = { ...newCourseBody, id: SAMPLE_COURSE.id }
    const renamed = { ...SAMPLE_COURSE, name: 'Curso de prueba' }
    const removeCourse = jest.fn(async () => undefined)
    await initApp({
      addCourse: async () => created,
      retrieveCourseById: async () => SAMPLE_COURSE,
      modifyCourse: async () => renamed,
      removeCourse,
    })

    await request(app.getHttpServer())
      .post('/course')
      .send(newCourseBody)
      .expect(201, created)
    await request(app.getHttpServer())
      .get(`/course/${SAMPLE_COURSE.id}`)
      .expect(200, SAMPLE_COURSE)
    await request(app.getHttpServer())
      .patch(`/course/${SAMPLE_COURSE.id}`)
      .send({ name: 'Curso de prueba' })
      .expect(200, renamed)
    await request(app.getHttpServer())
      .delete(`/course/${SAMPLE_COURSE.id}`)
      .expect(204)
    expect(removeCourse).toHaveBeenCalledWith(SAMPLE_COURSE.id)
  })

  it('returns 404 for an unknown course id', async () => {
    const missing = async (): Promise<never> => {
      throw new NotFoundError('no existe', { id: 'course.missing' })
    }
    await initApp({
      retrieveCourseById: async () => null,
      modifyCourse: missing,
      removeCourse: missing,
    })

    await request(app.getHttpServer())
      .get(`/course/${UNKNOWN_COURSE_ID}`)
      .expect(404)

    await request(app.getHttpServer())
      .patch(`/course/${UNKNOWN_COURSE_ID}`)
      .send({ name: 'Curso de prueba' })
      .expect(404)

    await request(app.getHttpServer())
      .delete(`/course/${UNKNOWN_COURSE_ID}`)
      .expect(404)
  })

  it('returns 400 when the id is not a uuid', async () => {
    await initApp()

    await request(app.getHttpServer()).get('/course/abc').expect(400)
    await request(app.getHttpServer())
      .patch('/course/abc')
      .send({ name: 'Curso de prueba' })
      .expect(400)

    await request(app.getHttpServer()).delete('/course/abc').expect(400)
  })

  it('returns 503 when postgres throws', async () => {
    await initApp({
      retrieveCourseById: async () => {
        throw new Error('connection refused')
      },
      addCourse: async () => {
        throw new Error('connection refused')
      },
      modifyCourse: async () => {
        throw new Error('connection refused')
      },
      removeCourse: async () => {
        throw new Error('connection refused')
      },
    })

    await request(app.getHttpServer())
      .get(`/course/${UNKNOWN_COURSE_ID}`)
      .expect(503)

    await request(app.getHttpServer())
      .post('/course')
      .send(newCourseBody)
      .expect(503)

    await request(app.getHttpServer())
      .patch(`/course/${UNKNOWN_COURSE_ID}`)
      .send({ name: 'Curso de prueba' })
      .expect(503)

    await request(app.getHttpServer())
      .delete(`/course/${UNKNOWN_COURSE_ID}`)
      .expect(503)
  })

  it('returns 409 when the course is already taken', async () => {
    const taken = async (): Promise<never> => {
      throw new ConflictError('ya existe', { id: 'course.acronym.taken' })
    }
    await initApp({ addCourse: taken, modifyCourse: taken })

    await request(app.getHttpServer())
      .post('/course')
      .send(newCourseBody)
      .expect(409)

    await request(app.getHttpServer())
      .patch(`/course/${UNKNOWN_COURSE_ID}`)
      .send({ acronym: 'string' })
      .expect(409)
  })

  it('returns 404 when the organization is missing', async () => {
    await initApp({
      addCourse: async () => {
        throw new NotFoundError('no existe', { id: 'organization.missing' })
      },
    })

    const missingOrganizationId = '11111111-1111-4111-8111-111111111111'

    await request(app.getHttpServer())
      .post('/course')
      .send({
        ...newCourseBody,
        organization_id: missingOrganizationId,
      })
      .expect(404)
  })

  it('POST /course returns 400 when name or acronym is empty', async () => {
    await initApp()

    await request(app.getHttpServer())
      .post('/course')
      .send({ ...newCourseBody, name: '   ' })
      .expect(400)

    await request(app.getHttpServer())
      .post('/course')
      .send({ ...newCourseBody, acronym: '' })
      .expect(400)
  })

  it('returns 400 when patch sends null for a field', async () => {
    await initApp()

    await request(app.getHttpServer())
      .patch(`/course/${SAMPLE_COURSE.id}`)
      .send({ name: null })
      .expect(400)
  })

  it('POST /course returns 400 for an invalid ISO date', async () => {
    await initApp()

    await request(app.getHttpServer())
      .post('/course')
      .send({ ...newCourseBody, start_at: '2026-02-30T09:00:00.000Z' })
      .expect(400)
  })
})
