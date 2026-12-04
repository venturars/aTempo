import { ConflictError, NotFoundError } from '@atempo/errors'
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

const UNKNOWN_UUID = '22222222-2222-4222-8222-222222222222'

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

    await request(app.getHttpServer())
      .get('/organization')
      .expect(200)
      .expect([])
  })

  it('GET /organization returns 503 when PostgreSQL fails', async () => {
    await initApp({
      retrieveAllOrganizations: async () => {
        throw new Error('PostgreSQL unavailable')
      },
    })

    await request(app.getHttpServer()).get('/organization').expect(503)
  })

  describe('detalle y escritura', () => {
    const storedOrganization: OrganizationRecord = {
      id: UNKNOWN_UUID,
      name: 'Academia Horizonte',
      tax_id: 'B12345678',
    }
    const adminBody = {
      identification_document: '12345678A',
      email: 'ada@example.test',
      first_name: 'Ada',
      last_name: 'López',
      birth_date: null,
      phone: null,
    }
    const newOrganizationBody = {
      name: 'Academia Horizonte',
      tax_id: 'B12345678',
      admin: adminBody,
    }
    const storedAdmin = {
      id: '33333333-3333-4333-8333-333333333333',
      ...adminBody,
    }

    it('GET /organization/:id returns the organization', async () => {
      const retrieveOrganizationById = jest.fn(async () => storedOrganization)
      await initApp({ retrieveOrganizationById })

      await request(app.getHttpServer())
        .get(`/organization/${UNKNOWN_UUID}`)
        .expect(200, storedOrganization)
      expect(retrieveOrganizationById).toHaveBeenCalledWith(UNKNOWN_UUID)
    })

    it('GET /organization/:id returns 404 when it does not exist', async () => {
      await initApp({ retrieveOrganizationById: async () => null })

      await request(app.getHttpServer())
        .get(`/organization/${UNKNOWN_UUID}`)
        .expect(404)
    })

    it('POST /organization returns 201 with organization and admin', async () => {
      const registerOrganization = jest.fn(async () => ({
        organization: storedOrganization,
        admin: storedAdmin,
      }))
      await initApp({ registerOrganization })

      await request(app.getHttpServer())
        .post('/organization')
        .send(newOrganizationBody)
        .expect(201, { organization: storedOrganization, admin: storedAdmin })
      expect(registerOrganization).toHaveBeenCalledWith(
        { name: 'Academia Horizonte', tax_id: 'B12345678' },
        adminBody,
      )
    })

    it('POST /organization sends null for a missing birth_date and phone', async () => {
      const registerOrganization = jest.fn(async () => ({
        organization: storedOrganization,
        admin: storedAdmin,
      }))
      await initApp({ registerOrganization })
      const adminWithoutOptionals: Record<string, unknown> = { ...adminBody }
      delete adminWithoutOptionals.birth_date
      delete adminWithoutOptionals.phone

      await request(app.getHttpServer())
        .post('/organization')
        .send({ ...newOrganizationBody, admin: adminWithoutOptionals })
        .expect(201)
      expect(registerOrganization).toHaveBeenCalledWith(
        { name: 'Academia Horizonte', tax_id: 'B12345678' },
        adminBody,
      )
    })

    it('POST /organization trims the texts and ignores the ids of the body', async () => {
      const registerOrganization = jest.fn(async () => ({
        organization: storedOrganization,
        admin: storedAdmin,
      }))
      await initApp({ registerOrganization })

      await request(app.getHttpServer())
        .post('/organization')
        .send({
          id: UNKNOWN_UUID,
          name: '  Academia Horizonte ',
          tax_id: ' B12345678  ',
          admin: { ...adminBody, id: UNKNOWN_UUID, first_name: ' Ada ' },
        })
        .expect(201)
      expect(registerOrganization).toHaveBeenCalledWith(
        { name: 'Academia Horizonte', tax_id: 'B12345678' },
        adminBody,
      )
    })

    describe('POST /organization returns 400 for an invalid body', () => {
      const withoutKey = (
        source: Record<string, unknown>,
        key: string,
      ): Record<string, unknown> => {
        const copy = { ...source }
        delete copy[key]
        return copy
      }
      const invalidBodies: [string, Record<string, unknown>][] = [
        ['without admin', withoutKey(newOrganizationBody, 'admin')],
        ['with a null admin', { ...newOrganizationBody, admin: null }],
        [
          'with an admin that is not an object',
          { ...newOrganizationBody, admin: 'Ada' },
        ],
        ['with an array as admin', { ...newOrganizationBody, admin: [] }],
        ['without name', withoutKey(newOrganizationBody, 'name')],
        ['with an empty name', { ...newOrganizationBody, name: '' }],
        ['with a blank tax_id', { ...newOrganizationBody, tax_id: '   ' }],
        ['without tax_id', withoutKey(newOrganizationBody, 'tax_id')],
        [
          'with an empty admin email',
          { ...newOrganizationBody, admin: { ...adminBody, email: '' } },
        ],
        [
          'without admin document',
          {
            ...newOrganizationBody,
            admin: withoutKey(adminBody, 'identification_document'),
          },
        ],
        [
          'with a null admin first_name',
          { ...newOrganizationBody, admin: { ...adminBody, first_name: null } },
        ],
        [
          'with an empty admin last_name',
          { ...newOrganizationBody, admin: { ...adminBody, last_name: '' } },
        ],
        [
          'with a birth_date that is not text',
          {
            ...newOrganizationBody,
            admin: { ...adminBody, birth_date: 19901209 },
          },
        ],
      ]

      it.each(invalidBodies)('%s', async (_name, body) => {
        const registerOrganization = jest.fn()
        await initApp({ registerOrganization })

        await request(app.getHttpServer())
          .post('/organization')
          .send(body)
          .expect(400)
        expect(registerOrganization).not.toHaveBeenCalled()
      })
    })

    it('POST /organization returns 409 when the repository reports a conflict', async () => {
      await initApp({
        registerOrganization: async () => {
          throw new ConflictError('ya existe', {
            id: 'organization.tax_id.taken',
          })
        },
      })

      await request(app.getHttpServer())
        .post('/organization')
        .send(newOrganizationBody)
        .expect(409, { message: 'Conflict', statusCode: 409 })
    })

    it('PATCH /organization/:id sends only the received fields', async () => {
      const modifyOrganization = jest.fn(async () => storedOrganization)
      await initApp({ modifyOrganization })

      await request(app.getHttpServer())
        .patch(`/organization/${UNKNOWN_UUID}`)
        .send({ name: ' Academia Horizonte ' })
        .expect(200, storedOrganization)
      await request(app.getHttpServer())
        .patch(`/organization/${UNKNOWN_UUID}`)
        .send({ tax_id: 'B12345678', id: 'ignored' })
        .expect(200)

      expect(modifyOrganization).toHaveBeenNthCalledWith(1, UNKNOWN_UUID, {
        name: 'Academia Horizonte',
      })
      expect(modifyOrganization).toHaveBeenNthCalledWith(2, UNKNOWN_UUID, {
        tax_id: 'B12345678',
      })
    })

    it.each([
      ['name', ''],
      ['name', '   '],
      ['name', null],
      ['tax_id', ''],
      ['tax_id', null],
      ['name', 123],
    ])(
      'PATCH /organization/:id returns 400 for empty or null fields (%s: %p)',
      async (field, value) => {
        const modifyOrganization = jest.fn()
        await initApp({ modifyOrganization })

        await request(app.getHttpServer())
          .patch(`/organization/${UNKNOWN_UUID}`)
          .send({ [field]: value })
          .expect(400)
        expect(modifyOrganization).not.toHaveBeenCalled()
      },
    )

    it('PATCH /organization/:id returns 404 and 409 from the repository errors', async () => {
      await initApp({
        modifyOrganization: async (_id, changes) => {
          if (changes.tax_id === 'B00000002') {
            throw new ConflictError('ya existe', {
              id: 'organization.tax_id.taken',
            })
          }
          throw new NotFoundError('no existe', { id: 'organization.missing' })
        },
      })

      await request(app.getHttpServer())
        .patch(`/organization/${UNKNOWN_UUID}`)
        .send({ name: 'Nueva' })
        .expect(404)
      await request(app.getHttpServer())
        .patch(`/organization/${UNKNOWN_UUID}`)
        .send({ tax_id: 'B00000002' })
        .expect(409)
    })

    it('DELETE /organization/:id returns 204 without a body', async () => {
      const removeOrganization = jest.fn(async () => undefined)
      await initApp({ removeOrganization })

      const response = await request(app.getHttpServer())
        .delete(`/organization/${UNKNOWN_UUID}`)
        .expect(204)
      expect(response.text).toBe('')
      expect(removeOrganization).toHaveBeenCalledWith(UNKNOWN_UUID)
    })

    it('DELETE /organization/:id returns 404 when the repository does not find it', async () => {
      await initApp({
        removeOrganization: async () => {
          throw new NotFoundError('no existe', { id: 'organization.missing' })
        },
      })

      await request(app.getHttpServer())
        .delete(`/organization/${UNKNOWN_UUID}`)
        .expect(404)
    })

    it('/organization/:id returns 400 for an id that is not a UUID', async () => {
      const retrieveOrganizationById = jest.fn()
      const modifyOrganization = jest.fn()
      const removeOrganization = jest.fn()
      await initApp({
        retrieveOrganizationById,
        modifyOrganization,
        removeOrganization,
      })

      await request(app.getHttpServer()).get('/organization/abc').expect(400)
      await request(app.getHttpServer())
        .patch('/organization/abc')
        .send({ name: 'Nueva' })
        .expect(400)
      await request(app.getHttpServer()).delete('/organization/abc').expect(400)
      expect(retrieveOrganizationById).not.toHaveBeenCalled()
      expect(modifyOrganization).not.toHaveBeenCalled()
      expect(removeOrganization).not.toHaveBeenCalled()
    })

    it('organization routes return 503 when PostgreSQL fails', async () => {
      const fails = async (): Promise<never> => {
        throw new Error('PostgreSQL unavailable')
      }
      await initApp({
        retrieveOrganizationById: fails,
        registerOrganization: fails,
        modifyOrganization: fails,
        removeOrganization: fails,
      })

      await request(app.getHttpServer())
        .get(`/organization/${UNKNOWN_UUID}`)
        .expect(503)
      await request(app.getHttpServer())
        .post('/organization')
        .send(newOrganizationBody)
        .expect(503)
      await request(app.getHttpServer())
        .patch(`/organization/${UNKNOWN_UUID}`)
        .send({ name: 'Nueva' })
        .expect(503)
      await request(app.getHttpServer())
        .delete(`/organization/${UNKNOWN_UUID}`)
        .expect(503)
    })
  })
})
