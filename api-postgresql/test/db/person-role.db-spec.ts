import { INestApplication } from '@nestjs/common'
import { Pool } from 'pg'
import request from 'supertest'
import { App } from 'supertest/types'
import { startApp } from './test-app'
import { emptyTables, insertPerson, useTestDatabase } from './test-database'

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
})
