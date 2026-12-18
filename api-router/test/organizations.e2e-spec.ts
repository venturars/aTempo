import { INestApplication, UnauthorizedException } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import {
  AppError,
  createSdk,
  err,
  ok,
  type AdminDirectoryState,
  type AdminDirectoryStore,
} from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import { configureApp } from '../src/configure-app'
import { IdentityProvider } from '../src/auth/identity-provider'

const auth = { Authorization: 'Bearer test-token' }

const adminBody = {
  name: 'Neoland',
  tax_id: 'B87654321',
  first_name: 'Ventura',
  last_name: 'Rodríguez',
  identification_document: '12345678A',
  email: 'profesor@atempo.test',
}

describe('Organizations HTTP (e2e)', () => {
  let app: INestApplication<App>

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ATEMPO_SDK)
      .useValue(createSdk())
      .overrideProvider(IdentityProvider)
      .useValue({
        verifyAccountId: async (token: string) => {
          if (token === 'other-token' || token === 'same-email-other-token')
            return 'auth0|other'
          if (token === 'test-token' || token === 'web-token')
            return 'auth0|owner'
          throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
        },
        verifyAccessToken: async (token: string) => {
          if (token === 'unverified-token')
            return { email: 'profesor@atempo.test', emailVerified: false }
          if (token === 'other-token')
            return { email: 'otro@atempo.test', emailVerified: true }
          if (
            token === 'test-token' ||
            token === 'web-token' ||
            token === 'same-email-other-token'
          )
            return { email: 'profesor@atempo.test', emailVerified: true }
          throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
        },
      })
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  })

  afterEach(async () => {
    await app.close()
  })

  it('rejects requests without Bearer', async () => {
    await request(app.getHttpServer())
      .post('/organizations')
      .send(adminBody)
      .expect(401)
  })

  it('requires verified email ownership before creating the first organization', async () => {
    await request(app.getHttpServer())
      .post('/organizations')
      .set('Authorization', 'Bearer unverified-token')
      .send(adminBody)
      .expect(403)
    await request(app.getHttpServer())
      .post('/organizations')
      .set('Authorization', 'Bearer other-token')
      .send(adminBody)
      .expect(403)
    await request(app.getHttpServer())
      .post('/organizations')
      .set(auth)
      .send(adminBody)
      .expect(201)
  })

  it('accepts the web access cookie', async () => {
    await request(app.getHttpServer())
      .post('/organizations')
      .set('Origin', 'http://localhost:5191')
      .set('Cookie', 'atempo_access=web-token')
      .send(adminBody)
      .expect(201)
  })

  it('rejects the web access cookie from another origin', async () => {
    await request(app.getHttpServer())
      .post('/organizations')
      .set('Origin', 'http://localhost:6006')
      .set('Cookie', 'atempo_access=web-token')
      .send(adminBody)
      .expect(403)
      .expect(({ body }) => expect(body.code).toBe('WEB_ORIGIN_NOT_ALLOWED'))
  })

  it('rejects a cookie write without Origin', async () => {
    await request(app.getHttpServer())
      .post('/organizations')
      .set('Cookie', 'atempo_access=web-token')
      .send(adminBody)
      .expect(403)
  })

  it('accepts a same-origin cookie read without Origin', async () => {
    const created = await request(app.getHttpServer())
      .post('/organizations')
      .set(auth)
      .send(adminBody)
      .expect(201)
    await request(app.getHttpServer())
      .get(`/organizations/${created.body.organization.id}`)
      .set('Cookie', 'atempo_access=web-token')
      .expect(200)
  })

  it('rejects requests without credentials', async () => {
    await request(app.getHttpServer())
      .get('/people/00000000-0000-4000-8000-000000000000')
      .expect(401)
      .expect(({ body }) => expect(body.code).toBe('UNAUTHENTICATED'))
  })

  it('rejects an empty web access cookie', async () => {
    await request(app.getHttpServer())
      .post('/organizations')
      .set('Cookie', 'atempo_access=')
      .send(adminBody)
      .expect(401)
  })

  it('creates an organization and lists its people', async () => {
    const created = await request(app.getHttpServer())
      .post('/organizations')
      .set(auth)
      .send(adminBody)
      .expect(201)

    const organizationId = created.body.organization.id as string

    await request(app.getHttpServer())
      .get(`/organizations/${organizationId}`)
      .set(auth)
      .expect(200)
      .expect((res) => {
        expect(res.body.name).toBe('Neoland')
        expect(res.body.tax_id).toBe('B87654321')
      })

    const invited = await request(app.getHttpServer())
      .post(`/organizations/${organizationId}/people`)
      .set(auth)
      .send({
        first_name: 'Lucía',
        last_name: 'García',
        identification_document: '87654321B',
        email: 'lucia@neoland.example',
        role: 'teacher',
      })
      .expect(201)

    expect(invited.body.roles).toEqual(['teacher'])
    expect(invited.body.invitation_status).toBe('pending')

    const list = await request(app.getHttpServer())
      .get(`/organizations/${organizationId}/people`)
      .set(auth)
      .expect(200)

    expect(list.body).toHaveLength(2)
  })

  it('replays a signup only for the verified subject and unchanged request', async () => {
    const key = '98b87496-7401-41c5-8629-ec29d3ecc21a'
    const create = (token: string, body = adminBody) =>
      request(app.getHttpServer())
        .post('/organizations')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', key)
        .send(body)
    const first = await create('test-token').expect(201)
    const replay = await create('test-token').expect(201)
    expect(replay.body).toEqual(first.body)
    await create('test-token', { ...adminBody, name: 'Altered' }).expect(409)
    const other = await create('same-email-other-token').expect(409)
    expect(JSON.stringify(other.body)).not.toContain(first.body.organization.id)
    await create('invalid-token').expect(401)
  })

  it('rejects an invalid idempotency key before creating an organization', async () => {
    await request(app.getHttpServer())
      .post('/organizations')
      .set(auth)
      .set('Idempotency-Key', 'not-a-uuid')
      .send(adminBody)
      .expect(400)
  })

  it('rejects duplicate tax_id on second organization', async () => {
    await request(app.getHttpServer())
      .post('/organizations')
      .set(auth)
      .send(adminBody)
      .expect(201)

    const response = await request(app.getHttpServer())
      .post('/organizations')
      .set({ Authorization: 'Bearer other-token' })
      .send({
        ...adminBody,
        name: 'Otra',
        email: 'otro@atempo.test',
        identification_document: '11111111C',
      })
      .expect(409)

    expect(response.body.code).toBe('CONFLICT')
  })

  it('requires a credential for the organization dashboard', async () => {
    await request(app.getHttpServer())
      .get('/organization/dashboard?time_zone=Europe/Madrid')
      .expect(401)
  })
})

describe('Organization signup with a persistent directory', () => {
  it('recovers a committed lost response only for the verified subject', async () => {
    let revision = 0
    let state: AdminDirectoryState | null = null
    let loseResponse = true
    const store: AdminDirectoryStore = {
      read: async () => ok({ revision, state }),
      save: async (patch) => {
        if (patch.revision !== revision) return ok(false)
        state = {
          version: 2,
          organizations: patch.changes.upserts?.organizations ?? [],
          people: patch.changes.upserts?.people ?? [],
          courses: [],
          enrollments: [],
          planningCourses: [],
          sessions: [],
        }
        revision++
        if (loseResponse) {
          loseResponse = false
          return err(new AppError('PERSISTENCE', 'Lost response'))
        }
        return ok(true)
      },
    }
    const fixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ATEMPO_SDK)
      .useValue(createSdk({ adminState: store }))
      .overrideProvider(IdentityProvider)
      .useValue({
        verifyAccessToken: async () => ({
          email: 'profesor@atempo.test',
          emailVerified: true,
        }),
        verifyAccountId: async (token: string) =>
          token === 'other' ? 'auth0|other' : 'auth0|owner',
      })
      .compile()
    const app = fixture.createNestApplication()
    configureApp(app)
    await app.init()
    try {
      const create = (token: string) =>
        request(app.getHttpServer())
          .post('/organizations')
          .set('Authorization', `Bearer ${token}`)
          .set('Idempotency-Key', '98b87496-7401-41c5-8629-ec29d3ecc21a')
          .send(adminBody)
      await create('owner').expect(503)
      expect(revision).toBe(1)
      const replay = await create('owner').expect(201)
      expect(replay.body.organization.tax_id).toBe('B87654321')
      const other = await create('other').expect(409)
      expect(JSON.stringify(other.body)).not.toContain(
        replay.body.organization.id,
      )
      expect(revision).toBe(1)
    } finally {
      await app.close()
    }
  })
})
