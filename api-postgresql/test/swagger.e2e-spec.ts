import { INestApplication } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'

describe('Swagger (e2e)', () => {
  let app: INestApplication<App>

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  })

  afterEach(async () => {
    await app.close()
  })

  it('GET /docs serves Swagger UI', () => {
    return request(app.getHttpServer())
      .get('/docs')
      .expect(200)
      .expect('content-type', /html/)
  })

  it('GET /docs-json exposes OpenAPI with /health, /course, /person-role, /person and /organization', async () => {
    const response = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200)

    expect(response.body.paths).toHaveProperty('/health')
    expect(response.body.paths).toHaveProperty('/person')
    expect(response.body.paths).toHaveProperty('/course')
    expect(response.body.paths).toHaveProperty('/person/{id}')
    expect(response.body.paths).toHaveProperty('/person-role')
    expect(response.body.paths).toHaveProperty('/person-course')
    expect(response.body.paths).toHaveProperty('/organization')
  })

  it('GET /docs-json exposes GET /person-course with its tag', async () => {
    const response = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200)

    expect(response.body.paths['/person-course']).toHaveProperty('get')
    expect(response.body.paths['/person-course'].get.tags).toContain(
      'person-course',
    )
  })

  it('GET /docs-json documents GET /organization and its array response', async () => {
    const response = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200)

    const organizationRoute = response.body.paths['/organization'].get

    expect(organizationRoute.tags).toContain('organization')
    expect(
      organizationRoute.responses['200'].content['application/json'].schema,
    ).toEqual({
      type: 'array',
      items: { $ref: '#/components/schemas/OrganizationResponseDto' },
    })
  })

  it('GET /docs-json exposes POST /person-course with its tag', async () => {
    const response = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200)

    expect(response.body.paths['/person-course']).toHaveProperty('post')
    expect(response.body.paths['/person-course'].post.tags).toContain(
      'person-course',
    )
  })

  it('GET /docs-json exposes DELETE /person-course/{personId}/{courseId}', async () => {
    const response = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200)

    const route = response.body.paths['/person-course/{personId}/{courseId}']

    expect(route).toHaveProperty('delete')
    expect(route.delete.tags).toContain('person-course')
  })

  it('GET /docs-json exposes POST /person-role', async () => {
    const response = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200)

    expect(response.body.paths['/person-role']).toHaveProperty('post')
    expect(response.body.paths['/person-role'].post.tags).toContain(
      'person-role',
    )
  })

  it('GET /docs-json documents POST, PATCH and DELETE of /person with their codes', async () => {
    const response = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200)

    const collection = response.body.paths['/person']
    const item = response.body.paths['/person/{id}']

    expect(collection.post.tags).toContain('person')
    expect(Object.keys(collection.post.responses)).toEqual(
      expect.arrayContaining(['201', '400', '409', '503']),
    )
    expect(item.patch.tags).toContain('person')
    expect(Object.keys(item.patch.responses)).toEqual(
      expect.arrayContaining(['200', '400', '404', '409', '503']),
    )
    expect(item.delete.tags).toContain('person')
    expect(Object.keys(item.delete.responses)).toEqual(
      expect.arrayContaining(['204', '400', '404', '409', '503']),
    )
  })

  it('GET /docs-json documents GET, POST, PATCH and DELETE of /organization with their codes', async () => {
    const response = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200)

    const collection = response.body.paths['/organization']
    const item = response.body.paths['/organization/{id}']

    expect(collection.post.tags).toContain('organization')
    expect(Object.keys(collection.post.responses)).toEqual(
      expect.arrayContaining(['201', '400', '409', '503']),
    )
    expect(item.get.tags).toContain('organization')
    expect(Object.keys(item.get.responses)).toEqual(
      expect.arrayContaining(['200', '400', '404', '503']),
    )
    expect(item.patch.tags).toContain('organization')
    expect(Object.keys(item.patch.responses)).toEqual(
      expect.arrayContaining(['200', '400', '404', '409', '503']),
    )
    expect(item.delete.tags).toContain('organization')
    expect(Object.keys(item.delete.responses)).toEqual(
      expect.arrayContaining(['204', '400', '404', '503']),
    )
  })
})
