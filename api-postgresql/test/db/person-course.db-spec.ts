import { INestApplication } from '@nestjs/common'
import { Pool } from 'pg'
import request from 'supertest'
import { App } from 'supertest/types'
import { startApp } from './test-app'
import {
  countRows,
  emptyTables,
  insertCourse,
  insertOrganization,
  insertPerson,
  useTestDatabase,
} from './test-database'

const UNKNOWN_ID = '22222222-2222-4222-8222-222222222222'

describe('PersonCourse contra PostgreSQL', () => {
  let database: Pool
  let app: INestApplication<App>
  let courseId: string

  beforeAll(async () => {
    database = useTestDatabase()
    app = await startApp()
  })

  beforeEach(async () => {
    await emptyTables(database)
    courseId = await insertCourse(database, await insertOrganization(database))
  })

  afterAll(async () => {
    await app?.close()
    await database?.end()
  })

  function enroll(personId: string, targetCourseId: string = courseId) {
    return request(app.getHttpServer())
      .post('/person-course')
      .send({ person_id: personId, course_id: targetCourseId })
  }

  describe('lo que no cambia', () => {
    it.each(['student', 'teacher'] as const)(
      'matricula a un %s y lo lista',
      async (role) => {
        const personId = await insertPerson(database, role)
        const enrollment = { person_id: personId, course_id: courseId }

        await enroll(personId).expect(201, enrollment)
        await request(app.getHttpServer())
          .get('/person-course')
          .expect(200, [enrollment])
      },
    )

    it('devuelve los id en minúsculas aunque lleguen en mayúsculas', async () => {
      const personId = await insertPerson(database, 'student')

      await enroll(personId.toUpperCase(), courseId.toUpperCase()).expect(201, {
        person_id: personId,
        course_id: courseId,
      })
    })

    it('responde 409 si la matrícula ya existe', async () => {
      const personId = await insertPerson(database, 'student')
      await enroll(personId).expect(201)

      await enroll(personId).expect(409, {
        message: 'Conflict',
        statusCode: 409,
      })
    })

    it('responde 404 si no existe la persona o el curso', async () => {
      const personId = await insertPerson(database, 'student')
      const notFound = { message: 'Not Found', statusCode: 404 }

      await enroll(UNKNOWN_ID).expect(404, notFound)
      await enroll(personId, UNKNOWN_ID).expect(404, notFound)
    })

    it('borra la matrícula y responde 404 si ya no está', async () => {
      const personId = await insertPerson(database, 'student')
      await enroll(personId).expect(201)

      await request(app.getHttpServer())
        .delete(`/person-course/${personId}/${courseId}`)
        .expect(204)
      expect(await countRows(database, 'person_course')).toBe(0)
      await request(app.getHttpServer())
        .delete(`/person-course/${personId}/${courseId}`)
        .expect(404, { message: 'Not Found', statusCode: 404 })
    })
  })

  describe('las reglas de data-access/postgres', () => {
    it.each([null, 'organization_admin'] as const)(
      'no matricula a una persona con rol %s',
      async (role) => {
        const personId = await insertPerson(database, role)

        await enroll(personId).expect(409, {
          message: 'Conflict',
          statusCode: 409,
        })
        expect(await countRows(database, 'person_course')).toBe(0)
      },
    )
  })
})
