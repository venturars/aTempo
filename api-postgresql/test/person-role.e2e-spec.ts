import { ConflictError, NotFoundError } from '@atempo/errors'
import { INestApplication } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'
import {
  PersonRoleRecord,
  PersonRoleRepository,
} from '../src/person-role/person-role.repository'

const PERSON_ID = '8c540e7a-5e8e-4744-9896-e6159dbd0c72'
const TEACHER: PersonRoleRecord = { person_id: PERSON_ID, role: 'teacher' }
const ROLES = ['organization_admin', 'teacher', 'student'] as const

describe('PersonRole (e2e)', () => {
  let app: INestApplication<App>

  async function initApp(
    personRoles: Partial<PersonRoleRepository>,
  ): Promise<void> {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PersonRoleRepository)
      .useValue(personRoles)
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  }

  afterEach(async () => {
    await app?.close()
  })

  it('GET /person-role returns rows from the query layer', async () => {
    const rows: PersonRoleRecord[] = [
      {
        person_id: '11111111-1111-1111-1111-111111111111',
        role: 'student',
      },
    ]

    await initApp({ retrieveAllPersonRoles: async () => rows })

    await request(app.getHttpServer())
      .get('/person-role')
      .expect(200)
      .expect(rows)
  })

  it('GET /person-role returns 503 when PostgreSQL fails', async () => {
    await initApp({
      retrieveAllPersonRoles: async () => {
        throw new Error('connection refused')
      },
    })

    await request(app.getHttpServer()).get('/person-role').expect(503)
  })

  describe('POST /person-role', () => {
    it('returns 201 with the role sent to the contract', async () => {
      const assignRole = jest.fn(
        async (personRole: PersonRoleRecord) => personRole,
      )
      await initApp({ assignRole })

      await request(app.getHttpServer())
        .post('/person-role')
        .send(TEACHER)
        .expect(201, TEACHER)
      expect(assignRole).toHaveBeenCalledWith(TEACHER)
    })

    it.each(ROLES)('passes %s to the contract', async (role) => {
      const assignRole = jest.fn(
        async (personRole: PersonRoleRecord) => personRole,
      )
      await initApp({ assignRole })

      await request(app.getHttpServer())
        .post('/person-role')
        .send({ person_id: PERSON_ID, role })
        .expect(201)
      expect(assignRole).toHaveBeenCalledWith({ person_id: PERSON_ID, role })
    })

    it('returns 404 when the person is missing', async () => {
      await initApp({
        assignRole: async () => {
          throw new NotFoundError('no existe', { id: 'person.missing' })
        },
      })

      await request(app.getHttpServer())
        .post('/person-role')
        .send(TEACHER)
        .expect(404, { message: 'Not Found', statusCode: 404 })
    })

    it('returns 409 when the role is taken', async () => {
      await initApp({
        assignRole: async () => {
          throw new ConflictError('ya existe', { id: 'person_role.taken' })
        },
      })

      await request(app.getHttpServer())
        .post('/person-role')
        .send(TEACHER)
        .expect(409, { message: 'Conflict', statusCode: 409 })
    })

    it('returns 503 when the insert fails', async () => {
      await initApp({
        assignRole: async () => {
          throw new Error('PostgreSQL unavailable')
        },
      })

      await request(app.getHttpServer())
        .post('/person-role')
        .send(TEACHER)
        .expect(503)
    })

    it('does not repeat the person id in the error body', async () => {
      await initApp({
        assignRole: async () => {
          throw new ConflictError('ya existe', { id: 'person_role.taken' })
        },
      })

      const response = await request(app.getHttpServer())
        .post('/person-role')
        .send(TEACHER)
        .expect(409)
      expect(JSON.stringify(response.body)).not.toContain(PERSON_ID)
    })

    it.each([
      ['an empty body', {}],
      ['a missing person_id', { role: 'teacher' }],
      ['a missing role', { person_id: PERSON_ID }],
      ['an empty person_id', { person_id: '', role: 'teacher' }],
      ['an empty role', { person_id: PERSON_ID, role: '' }],
      ['a null person_id', { person_id: null, role: 'teacher' }],
      ['a null role', { person_id: PERSON_ID, role: null }],
      ['a numeric person_id', { person_id: 1, role: 'teacher' }],
      ['a numeric role', { person_id: PERSON_ID, role: 1 }],
      ['a person_id that is not a UUID', { person_id: 'abc', role: 'teacher' }],
      ['a role outside the three', { person_id: PERSON_ID, role: 'admin' }],
    ])('returns 400 for %s and does not call the contract', async (_, body) => {
      const assignRole = jest.fn()
      await initApp({ assignRole })

      await request(app.getHttpServer())
        .post('/person-role')
        .send(body)
        .expect(400)
      expect(assignRole).not.toHaveBeenCalled()
    })

    it('discards extra fields', async () => {
      const assignRole = jest.fn(
        async (personRole: PersonRoleRecord) => personRole,
      )
      await initApp({ assignRole })

      await request(app.getHttpServer())
        .post('/person-role')
        .send({ ...TEACHER, extra: 'x' })
        .expect(201, TEACHER)
      expect(assignRole).toHaveBeenCalledWith(TEACHER)
    })
  })

  describe('DELETE /person-role/:personId/:role', () => {
    it('returns 204 and sends the role to the contract', async () => {
      const revokeRole = jest.fn(async () => undefined)
      await initApp({ revokeRole })

      await request(app.getHttpServer())
        .delete(`/person-role/${PERSON_ID}/teacher`)
        .expect(204)
      expect(revokeRole).toHaveBeenCalledWith(TEACHER)
    })

    it.each(ROLES)('passes %s to the contract', async (role) => {
      const revokeRole = jest.fn(async () => undefined)
      await initApp({ revokeRole })

      await request(app.getHttpServer())
        .delete(`/person-role/${PERSON_ID}/${role}`)
        .expect(204)
      expect(revokeRole).toHaveBeenCalledWith({ person_id: PERSON_ID, role })
    })

    it('returns 404 when the person has no such role', async () => {
      await initApp({
        revokeRole: async () => {
          throw new NotFoundError('no existe', { id: 'person_role.missing' })
        },
      })

      await request(app.getHttpServer())
        .delete(`/person-role/${PERSON_ID}/teacher`)
        .expect(404, { message: 'Not Found', statusCode: 404 })
    })

    it('returns 409 when the role cannot be removed', async () => {
      await initApp({
        revokeRole: async () => {
          throw new ConflictError('matriculada', { id: 'person_role.enrolled' })
        },
      })

      await request(app.getHttpServer())
        .delete(`/person-role/${PERSON_ID}/teacher`)
        .expect(409, { message: 'Conflict', statusCode: 409 })
    })

    it('returns 503 when the delete fails', async () => {
      await initApp({
        revokeRole: async () => {
          throw new Error('PostgreSQL unavailable')
        },
      })

      await request(app.getHttpServer())
        .delete(`/person-role/${PERSON_ID}/teacher`)
        .expect(503)
    })

    it('returns 400 when a param is invalid and does not call the contract', async () => {
      const revokeRole = jest.fn()
      await initApp({ revokeRole })

      await request(app.getHttpServer())
        .delete('/person-role/abc/teacher')
        .expect(400)
      await request(app.getHttpServer())
        .delete(`/person-role/${PERSON_ID}/admin`)
        .expect(400)
      expect(revokeRole).not.toHaveBeenCalled()
    })
  })
})
