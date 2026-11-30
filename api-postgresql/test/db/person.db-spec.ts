import { INestApplication } from '@nestjs/common'
import { Pool } from 'pg'
import request from 'supertest'
import { App } from 'supertest/types'
import { startApp } from './test-app'
import { emptyTables, insertPerson, useTestDatabase } from './test-database'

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
})
