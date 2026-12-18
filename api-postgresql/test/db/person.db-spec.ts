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

describe('Person contra PostgreSQL', () => {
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

  function storedPerson(id: string) {
    return {
      id,
      identification_document: 'DOC-teacher',
      email: 'teacher@atempo.test',
      first_name: 'Ada',
      last_name: 'De Prueba',
      birth_date: '2000-01-15',
      phone: null,
    }
  }

  it('lista las personas y no cambia la fecha de nacimiento', async () => {
    await request(app.getHttpServer()).get('/person').expect(200, [])
    const id = await insertPerson(database, 'teacher')

    await request(app.getHttpServer())
      .get('/person')
      .expect(200, [storedPerson(id)])
  })

  it('devuelve una persona por su id, también escrito en mayúsculas', async () => {
    const id = await insertPerson(database, 'teacher')

    await request(app.getHttpServer())
      .get(`/person/${id}`)
      .expect(200, storedPerson(id))
    await request(app.getHttpServer())
      .get(`/person/${id.toUpperCase()}`)
      .expect(200, storedPerson(id))
  })

  it('responde 404 con un id que no existe y 400 si no es un UUID', async () => {
    await request(app.getHttpServer())
      .get(`/person/${UNKNOWN_ID}`)
      .expect(404, { message: 'Not Found', statusCode: 404 })
    await request(app.getHttpServer()).get('/person/abc').expect(400)
  })

  describe('escritura', () => {
    const badRequest = { message: 'Bad Request', statusCode: 400 }
    const conflict = { message: 'Conflict', statusCode: 409 }

    function newPerson(changes: Record<string, unknown> = {}) {
      return {
        identification_document: '87654321B',
        email: 'Grace@Example.test',
        first_name: 'Grace',
        last_name: 'Hopper',
        ...changes,
      }
    }

    async function enroll(personId: string): Promise<void> {
      const organizationId = await insertOrganization(database)
      const courseId = await insertCourse(database, organizationId)
      await database.query(
        'INSERT INTO person_course (person_id, course_id) VALUES ($1, $2)',
        [personId, courseId],
      )
    }

    it('escenario 1: da de alta sin fecha ni teléfono, con el email en minúsculas y sin rol', async () => {
      const response = await request(app.getHttpServer())
        .post('/person')
        .send(newPerson())
        .expect(201)

      expect(response.body).toEqual({
        id: expect.any(String),
        identification_document: '87654321B',
        email: 'grace@example.test',
        first_name: 'Grace',
        last_name: 'Hopper',
        birth_date: null,
        phone: null,
      })
      expect(await countRows(database, 'person')).toBe(1)
      expect(await countRows(database, 'person_role')).toBe(0)
      expect(await countRows(database, 'person_course')).toBe(0)
    })

    it('escenario 2: responde 409 con un email repetido en otras mayúsculas y no crea nada', async () => {
      await insertPerson(database, 'teacher')

      await request(app.getHttpServer())
        .post('/person')
        .send(newPerson({ email: 'TEACHER@atempo.test' }))
        .expect(409, conflict)

      expect(await countRows(database, 'person')).toBe(1)
    })

    it('escenario 2: responde 409 con un documento repetido y no crea nada', async () => {
      await insertPerson(database, 'teacher')

      await request(app.getHttpServer())
        .post('/person')
        .send(newPerson({ identification_document: 'doc-teacher' }))
        .expect(409, conflict)

      expect(await countRows(database, 'person')).toBe(1)
    })

    it('escenario 3: un PATCH solo con phone conserva el resto de campos', async () => {
      const id = await insertPerson(database, 'teacher')

      await request(app.getHttpServer())
        .patch(`/person/${id}`)
        .send({ phone: '+34611111111' })
        .expect(200, { ...storedPerson(id), phone: '+34611111111' })
      await request(app.getHttpServer())
        .get(`/person/${id}`)
        .expect(200, { ...storedPerson(id), phone: '+34611111111' })
    })

    it('un PATCH con null borra birth_date y phone', async () => {
      const id = await insertPerson(database, 'teacher')
      await database.query("UPDATE person SET phone = '+34600000000'")

      await request(app.getHttpServer())
        .patch(`/person/${id}`)
        .send({ birth_date: null, phone: null })
        .expect(200, { ...storedPerson(id), birth_date: null, phone: null })
    })

    it('un PATCH responde 409 si el email es de otra persona', async () => {
      await insertPerson(database, 'teacher')
      const id = await insertPerson(database, 'student', 'otra')

      await request(app.getHttpServer())
        .patch(`/person/${id}`)
        .send({ email: 'TEACHER@atempo.test' })
        .expect(409, conflict)
    })

    it('un PATCH o un DELETE responden 404 con un id que no existe', async () => {
      const notFound = { message: 'Not Found', statusCode: 404 }

      await request(app.getHttpServer())
        .patch(`/person/${UNKNOWN_ID}`)
        .send({ phone: '1' })
        .expect(404, notFound)
      await request(app.getHttpServer())
        .delete(`/person/${UNKNOWN_ID}`)
        .expect(404, notFound)
    })

    it('escenario 4: borrar un alumno matriculado quita la persona, su rol y su matrícula', async () => {
      const id = await insertPerson(database, 'student')
      await enroll(id)

      await request(app.getHttpServer()).delete(`/person/${id}`).expect(204)

      expect(await countRows(database, 'person')).toBe(0)
      expect(await countRows(database, 'person_role')).toBe(0)
      expect(await countRows(database, 'person_course')).toBe(0)
    })

    it('borra una persona sin rol', async () => {
      const id = await insertPerson(database, null)

      await request(app.getHttpServer()).delete(`/person/${id}`).expect(204)

      expect(await countRows(database, 'person')).toBe(0)
    })

    it('escenario 5: responde 409 al borrar a una administradora y no borra nada', async () => {
      const id = await insertPerson(database, 'organization_admin')

      await request(app.getHttpServer())
        .delete(`/person/${id}`)
        .expect(409, conflict)

      expect(await countRows(database, 'person')).toBe(1)
      expect(await countRows(database, 'person_role')).toBe(1)
    })

    it('escenario 5: responde 409 al borrar a una profesora con cursos y no borra nada', async () => {
      const id = await insertPerson(database, 'teacher')
      await enroll(id)

      await request(app.getHttpServer())
        .delete(`/person/${id}`)
        .expect(409, conflict)

      expect(await countRows(database, 'person')).toBe(1)
      expect(await countRows(database, 'person_role')).toBe(1)
      expect(await countRows(database, 'person_course')).toBe(1)
    })

    it('borra a una profesora sin cursos', async () => {
      const id = await insertPerson(database, 'teacher')

      await request(app.getHttpServer()).delete(`/person/${id}`).expect(204)

      expect(await countRows(database, 'person')).toBe(0)
      expect(await countRows(database, 'person_role')).toBe(0)
    })

    it.each([
      '1990-1-9',
      '09/12/1990',
      '1990-02-30',
      '1991-02-29',
      '1990-13-01',
    ])(
      'CB-02: birth_date %s responde 400 en el alta y en el cambio',
      async (birthDate) => {
        const id = await insertPerson(database, 'teacher')

        await request(app.getHttpServer())
          .post('/person')
          .send(newPerson({ birth_date: birthDate }))
          .expect(400, badRequest)
        await request(app.getHttpServer())
          .patch(`/person/${id}`)
          .send({ birth_date: birthDate })
          .expect(400, badRequest)

        expect(await countRows(database, 'person')).toBe(1)
        await request(app.getHttpServer())
          .get(`/person/${id}`)
          .expect(200, storedPerson(id))
      },
    )

    it('CB-02: una fecha válida se guarda sin cambios', async () => {
      const response = await request(app.getHttpServer())
        .post('/person')
        .send(newPerson({ birth_date: '2024-02-29' }))
        .expect(201)

      expect(response.body.birth_date).toBe('2024-02-29')
    })

    it('CB-03: un PATCH vacío responde 400, exista o no la persona', async () => {
      const id = await insertPerson(database, 'teacher')

      await request(app.getHttpServer())
        .patch(`/person/${id}`)
        .send({})
        .expect(400, badRequest)
      await request(app.getHttpServer())
        .patch(`/person/${UNKNOWN_ID}`)
        .send({})
        .expect(400, badRequest)
    })

    it('CB-03: un PATCH solo con campos ignorados responde 400, exista o no la persona', async () => {
      const id = await insertPerson(database, 'teacher')
      const ignored = { id: UNKNOWN_ID, role: 'student', unknown: 'x' }

      await request(app.getHttpServer())
        .patch(`/person/${id}`)
        .send(ignored)
        .expect(400, badRequest)
      await request(app.getHttpServer())
        .patch(`/person/${UNKNOWN_ID}`)
        .send(ignored)
        .expect(400, badRequest)
    })

    it('CB-04: un PATCH de cualquier campo pasa a minúsculas el email guardado', async () => {
      const id = await insertPerson(database, 'teacher')
      await database.query(
        "UPDATE person SET email = 'Teacher@Atempo.TEST' WHERE id = $1",
        [id],
      )

      const response = await request(app.getHttpServer())
        .patch(`/person/${id}`)
        .send({ phone: '+34611111111' })
        .expect(200)

      expect(response.body.email).toBe('teacher@atempo.test')
      const stored = await database.query<{ email: string }>(
        'SELECT email FROM person WHERE id = $1',
        [id],
      )
      expect(stored.rows[0]!.email).toBe('teacher@atempo.test')
    })
  })
})
