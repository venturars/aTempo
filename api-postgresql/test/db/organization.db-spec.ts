import { INestApplication } from '@nestjs/common'
import { Pool } from 'pg'
import request from 'supertest'
import { App } from 'supertest/types'
import { startApp } from './test-app'
import {
  emptyTables,
  insertOrganization,
  useTestDatabase,
} from './test-database'

describe('Organization contra PostgreSQL', () => {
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

  it('lista las organizaciones', async () => {
    await request(app.getHttpServer()).get('/organization').expect(200, [])
    const id = await insertOrganization(database)

    await request(app.getHttpServer())
      .get('/organization')
      .expect(200, [{ id, name: 'Academia de prueba', tax_id: 'B00000001' }])
  })
})
