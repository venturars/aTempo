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
const CONFLICT = { message: 'Conflict', statusCode: 409 }
const NOT_FOUND = { message: 'Not Found', statusCode: 404 }

describe('PersonRole contra PostgreSQL', () => {
  let database: Pool
  let app: INestApplication<App>

  beforeAll(async () => {
    database = useTestDatabase()
    app = await startApp()
  })

  beforeEach(async () => {
    await emptyTables(database)
  })

  afterAll(async () => {
    await app?.close()
    await database?.end()
  })

  it('lista los roles de cada persona', async () => {
    await request(app.getHttpServer()).get('/person-role').expect(200, [])
    const personId = await insertPerson(database, 'teacher')

    await request(app.getHttpServer())
      .get('/person-role')
      .expect(200, [{ person_id: personId, role: 'teacher' }])
  })

  function assign(personId: string, role: string) {
    return request(app.getHttpServer())
      .post('/person-role')
      .send({ person_id: personId, role })
  }

  function revoke(personId: string, role: string) {
    return request(app.getHttpServer()).delete(
      `/person-role/${personId}/${role}`,
    )
  }

  async function enrollInCourse(personId: string): Promise<void> {
    const courseId = await insertCourse(
      database,
      await insertOrganization(database),
    )
    await database.query(
      'INSERT INTO person_course (person_id, course_id) VALUES ($1, $2)',
      [personId, courseId],
    )
  }

  describe('POST /person-role', () => {
    it('asigna un rol y lo lista', async () => {
      const personId = await insertPerson(database, null)

      await assign(personId, 'student').expect(201, {
        person_id: personId,
        role: 'student',
      })
      await request(app.getHttpServer())
        .get('/person-role')
        .expect(200, [{ person_id: personId, role: 'student' }])
    })

    it('rechaza un rol repetido', async () => {
      const personId = await insertPerson(database, 'student')

      await assign(personId, 'student').expect(409, CONFLICT)
      expect(await countRows(database, 'person_role')).toBe(1)
    })

    it('rechaza mezclar student con otro rol', async () => {
      const student = await insertPerson(database, 'student', 'student-a')
      const teacher = await insertPerson(database, 'teacher', 'teacher-b')

      await assign(student, 'teacher').expect(409, CONFLICT)
      await assign(teacher, 'student').expect(409, CONFLICT)
      expect(await countRows(database, 'person_role')).toBe(2)
    })

    it('rechaza organization_admin', async () => {
      const personId = await insertPerson(database, null)

      await assign(personId, 'organization_admin').expect(409, CONFLICT)
      expect(await countRows(database, 'person_role')).toBe(0)
    })

    it('responde 404 si la persona no existe', async () => {
      await assign(UNKNOWN_ID, 'teacher').expect(404, NOT_FOUND)
      await assign(UNKNOWN_ID, 'student').expect(404, NOT_FOUND)
      expect(await countRows(database, 'person_role')).toBe(0)
    })

    it('responde 409 con organization_admin aunque la persona no exista', async () => {
      await assign(UNKNOWN_ID, 'organization_admin').expect(409, CONFLICT)
    })
  })

  describe('DELETE /person-role/:personId/:role', () => {
    it('quita el rol y deja a la persona sin roles', async () => {
      const personId = await insertPerson(database, 'student')

      await revoke(personId, 'student').expect(204)
      await request(app.getHttpServer()).get('/person-role').expect(200, [])
      expect(await countRows(database, 'person')).toBe(1)
    })

    it('responde 404 si no tiene el rol', async () => {
      const personId = await insertPerson(database, 'teacher')

      await revoke(personId, 'student').expect(404, NOT_FOUND)
      await revoke(UNKNOWN_ID, 'student').expect(404, NOT_FOUND)
      expect(await countRows(database, 'person_role')).toBe(1)
    })

    it('rechaza quitar el rol de quien está en un curso', async () => {
      const student = await insertPerson(database, 'student', 'student-a')
      await enrollInCourse(student)

      await revoke(student, 'student').expect(409, CONFLICT)
      expect(await countRows(database, 'person_role')).toBe(1)
    })

    it('rechaza quitar un rol que no tiene a quien está en un curso', async () => {
      const personId = await insertPerson(database, null)
      await enrollInCourse(personId)

      await revoke(personId, 'teacher').expect(409, CONFLICT)
      expect(await countRows(database, 'person_course')).toBe(1)
    })

    it('rechaza quitar organization_admin', async () => {
      const personId = await insertPerson(database, 'organization_admin')

      await revoke(personId, 'organization_admin').expect(409, CONFLICT)
      expect(await countRows(database, 'person_role')).toBe(1)
    })
  })
})
