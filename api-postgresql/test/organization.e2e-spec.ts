import { INestApplication } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'
import {
  OrganizationRecord,
  OrganizationRepository,
} from '../src/organization/organization.repository'

describe('Organization (e2e)', () => {
  let app: INestApplication<App>
  async function initApp(
    organizations: Partial<OrganizationRepository>,
  ): Promise<void> {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(OrganizationRepository)
      .useValue(organizations)
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  }

  afterEach(async () => {
    await app?.close()
  })

  it('GET /organization returns rows from the query layer', async () => {
    const rows: OrganizationRecord[] = [
      {
        id: '11111111-1111-1111-1111-111111111111',
        name: 'Academia Norte',
        tax_id: 'A12345678',
      },
    ]
    await initApp({ retrieveAllOrganizations: async () => rows })

    await request(app.getHttpServer())
      .get('/organization')
      .expect(200)
      .expect(rows)
  })

  it('GET /organization returns an empty array when there are no rows', async () => {
    await initApp({ retrieveAllOrganizations: async () => [] })

    await request(app.getHttpServer()).get('/organization').expect(200).expect([])
  })

  it('GET /organization returns 503 when PostgreSQL fails', async () => {
    await initApp({
      retrieveAllOrganizations: async () => {
        throw new Error('PostgreSQL unavailable')
      },
    })

    await request(app.getHttpServer()).get('/organization').expect(503)
  })
})
