import { ConflictError, NotFoundError } from '@atempo/errors'
import { INestApplication } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'
import { PersonCourseRepository } from '../src/person-course/person-course.repository'

const PAIR = {
  person_id: '8c540e7a-5e8e-4744-9896-e6159dbd0c72',
  course_id: 'a84c351e-80d1-4408-8d29-7915164ed167',
}
const PAIR_PATH = `/person-course/${PAIR.person_id}/${PAIR.course_id}`

describe('Person course (e2e)', () => {
  let app: INestApplication<App>

  async function initApp(
    personCourses: Partial<PersonCourseRepository> = {},
  ): Promise<void> {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PersonCourseRepository)
      .useValue(personCourses)
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  }

  afterEach(async () => {
    await app?.close()
  })

  describe('GET /person-course', () => {
    it('returns database rows as an array', async () => {
      await initApp({ retrieveAllPersonCourses: async () => [PAIR] })

      await request(app.getHttpServer())
        .get('/person-course')
        .expect(200, [PAIR])
    })

    it('returns an empty array when the table has no rows', async () => {
      await initApp({ retrieveAllPersonCourses: async () => [] })

      await request(app.getHttpServer()).get('/person-course').expect(200, [])
    })

    it('returns 503 when the query fails', async () => {
      await initApp({
        retrieveAllPersonCourses: async () => {
          throw new Error('PostgreSQL unavailable')
        },
      })

      await request(app.getHttpServer()).get('/person-course').expect(503)
    })
  })

  describe('POST /person-course', () => {
    it('returns 201 with the enrollment sent to the contract', async () => {
      const enrollPerson = jest.fn(async () => PAIR)
      await initApp({ enrollPerson })

      await request(app.getHttpServer())
        .post('/person-course')
        .send(PAIR)
        .expect(201, PAIR)
      expect(enrollPerson).toHaveBeenCalledWith(PAIR)
    })

    it('returns 404 when the person or the course is missing', async () => {
      await initApp({
        enrollPerson: async () => {
          throw new NotFoundError('no existe', { id: 'person.missing' })
        },
      })

      await request(app.getHttpServer())
        .post('/person-course')
        .send(PAIR)
        .expect(404)
    })

    it('returns 409 when the pair cannot be enrolled', async () => {
      await initApp({
        enrollPerson: async () => {
          throw new ConflictError('ya existe', { id: 'person_course.taken' })
        },
      })

      await request(app.getHttpServer())
        .post('/person-course')
        .send(PAIR)
        .expect(409)
    })

    it('returns 503 when the insert fails', async () => {
      await initApp({
        enrollPerson: async () => {
          throw new Error('PostgreSQL unavailable')
        },
      })

      await request(app.getHttpServer())
        .post('/person-course')
        .send(PAIR)
        .expect(503)
    })

    it('returns 400 when the body is empty', async () => {
      await initApp()

      await request(app.getHttpServer())
        .post('/person-course')
        .send({})
        .expect(400)
    })

    it('returns 400 when an id is not a UUID', async () => {
      await initApp()

      await request(app.getHttpServer())
        .post('/person-course')
        .send({ ...PAIR, person_id: 'not-a-uuid' })
        .expect(400)
    })

    it('returns 400 when the body is not JSON', async () => {
      await initApp()

      await request(app.getHttpServer())
        .post('/person-course')
        .set('Content-Type', 'application/json')
        .send('not-json')
        .expect(400)
    })
  })

  describe('DELETE /person-course/:personId/:courseId', () => {
    it('returns 204 and sends the enrollment to the contract', async () => {
      const unenrollPerson = jest.fn(async () => undefined)
      await initApp({ unenrollPerson })

      await request(app.getHttpServer()).delete(PAIR_PATH).expect(204)
      expect(unenrollPerson).toHaveBeenCalledWith(PAIR)
    })

    it('returns 404 when there is no such enrollment', async () => {
      await initApp({
        unenrollPerson: async () => {
          throw new NotFoundError('no existe', { id: 'person_course.missing' })
        },
      })

      await request(app.getHttpServer()).delete(PAIR_PATH).expect(404)
    })

    it('returns 503 when the delete fails', async () => {
      await initApp({
        unenrollPerson: async () => {
          throw new Error('PostgreSQL unavailable')
        },
      })

      await request(app.getHttpServer()).delete(PAIR_PATH).expect(503)
    })

    it('returns 400 when a param is not a UUID', async () => {
      await initApp()

      await request(app.getHttpServer())
        .delete(`/person-course/abc/${PAIR.course_id}`)
        .expect(400)
      await request(app.getHttpServer())
        .delete(`/person-course/${PAIR.person_id}/abc`)
        .expect(400)
    })
  })
})
