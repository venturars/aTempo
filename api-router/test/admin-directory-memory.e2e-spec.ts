import { INestApplication, UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { createSdk } from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { IdentityProvider } from '../src/auth/identity-provider'
import { configureApp } from '../src/configure-app'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'

describe('In-memory directory authorization', () => {
  let app: INestApplication<App>

  beforeEach(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ATEMPO_SDK)
      .useValue(createSdk())
      .overrideProvider(IdentityProvider)
      .useValue({
        verifyAccessToken: async (token: string) => {
          if (token === 'unverified')
            return { email: 'admin@example.test', emailVerified: false }
          if (['admin', 'other', 'pending'].includes(token))
            return { email: `${token}@example.test`, emailVerified: true }
          throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
        },
      })
      .compile()
    app = module.createNestApplication()
    configureApp(app)
    await app.init()
  })

  afterEach(async () => {
    await app.close()
  })

  it('limits directory access to verified active administrators in their organization', async () => {
    const server = app.getHttpServer()
    const create = (token: string, taxId: string, document: string) =>
      request(server)
        .post('/organizations')
        .auth(token, { type: 'bearer' })
        .send({
          name: 'School',
          tax_id: taxId,
          first_name: 'Admin',
          last_name: 'Example',
          identification_document: document,
          email: `${token}@example.test`,
        })

    const first = await create('admin', 'B87654321', '12345678A').expect(201)
    const second = await create('other', 'B12345678', '11111111B').expect(201)
    const org = first.body.organization.id as string
    const ownPerson = first.body.person.id as string
    const otherOrg = second.body.organization.id as string
    const otherPerson = second.body.person.id as string

    await request(server)
      .post(`/organizations/${org}/people`)
      .auth('admin', { type: 'bearer' })
      .send({
        first_name: 'Pending',
        last_name: 'Example',
        identification_document: '22222222C',
        email: 'pending@example.test',
        role: 'teacher',
      })
      .expect(201)

    await request(server)
      .get(`/organizations/${org}/people`)
      .auth('admin', { type: 'bearer' })
      .expect(200)
    await request(server)
      .patch(`/people/${ownPerson}`)
      .auth('admin', { type: 'bearer' })
      .send({ first_name: 'Updated' })
      .expect(200)
    for (const token of ['pending', 'unverified']) {
      await request(server)
        .get(`/organizations/${org}/people`)
        .auth(token, { type: 'bearer' })
        .expect(403)
      await request(server)
        .patch(`/people/${otherPerson}`)
        .auth(token, { type: 'bearer' })
        .send({ first_name: 'Changed' })
        .expect(403)
    }
    await request(server)
      .get(`/organizations/${otherOrg}/people`)
      .auth('admin', { type: 'bearer' })
      .expect(403)
    await request(server)
      .patch(`/people/${otherPerson}`)
      .auth('admin', { type: 'bearer' })
      .send({ first_name: 'Changed' })
      .expect(403)
  })
})
