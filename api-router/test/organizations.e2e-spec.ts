import { INestApplication } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { IdentityProvider } from '../src/auth/identity-provider'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import { configureApp } from '../src/configure-app'

import {
  adminAuthorization as auth,
  createDirectoryTestingSdk,
  directoryTestIdentity,
} from './directory-test-identity'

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
      .useValue(createDirectoryTestingSdk())
      .overrideProvider(IdentityProvider)
      .useValue(directoryTestIdentity)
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

  it('requires a verified administrator of the organization for directory access', async () => {
    const server = request(app.getHttpServer())
    const own = await server
      .post('/organizations')
      .set(auth)
      .send(adminBody)
      .expect(201)
    const other = await server
      .post('/organizations')
      .set(auth)
      .send({
        ...adminBody,
        name: 'Otra organización',
        tax_id: 'B12345678',
        identification_document: '11111111C',
        email: 'otra@atempo.test',
      })
      .expect(201)

    const ownPeople = `/organizations/${own.body.organization.id}/people`
    const otherPeople = `/organizations/${other.body.organization.id}/people`
    await server
      .get(ownPeople)
      .set('Authorization', 'Bearer expired-test-token')
      .expect(401)
    await server.get(otherPeople).set(auth).expect(403)
    await server.get(`/people/${other.body.person.id}`).set(auth).expect(403)

    const student = await server
      .post(ownPeople)
      .set(auth)
      .send({
        first_name: 'Ada',
        last_name: 'López',
        identification_document: '11223344C',
        email: 'ada.lopez@clase.test',
        role: 'student',
      })
      .expect(201)
    await server
      .get(ownPeople)
      .set('Authorization', 'Bearer student-token')
      .expect(403)
    await server.get(`/people/${student.body.id}`).set(auth).expect(200)
  })

  it('rejects duplicate tax_id on second organization', async () => {
    await request(app.getHttpServer())
      .post('/organizations')
      .set(auth)
      .send(adminBody)
      .expect(201)

    const response = await request(app.getHttpServer())
      .post('/organizations')
      .set(auth)
      .send({
        ...adminBody,
        name: 'Otra',
        email: 'otro@atempo.test',
        identification_document: '11111111C',
      })
      .expect(409)

    expect(response.body.code).toBe('CONFLICT')
  })

  it('does not expose organization dashboard', async () => {
    await request(app.getHttpServer())
      .get('/organization/dashboard')
      .set(auth)
      .expect(404)
  })
})
