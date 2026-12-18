import { INestApplication } from '@nestjs/common'
import { Pool } from 'pg'
import request from 'supertest'
import { App } from 'supertest/types'
import { startApp } from './test-app'
import { useTestDatabase } from './test-database'

describe('Health contra PostgreSQL', () => {
  let database: Pool
  let app: INestApplication<App>

  beforeAll(async () => {
    database = useTestDatabase()
    app = await startApp()
  })

  afterAll(async () => {
    await app?.close()
    await database?.end()
  })

  it('responde 200 cuando la base contesta', async () => {
    await request(app.getHttpServer())
      .get('/health')
      .expect(200, { status: 'ok', postgres: 'ok' })
  })
})
