import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { Pool } from 'pg'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../../src/app.module'
import { configureApp } from '../../src/configure-app'
import {
  countRows,
  emptyTables,
  enrollNewStudent,
  insertOrganization,
  useTestDatabase,
} from './test-database'

const UNKNOWN_ID = '22222222-2222-4222-8222-222222222222'

describe('Course contra PostgreSQL', () => {
  let database: Pool
  let app: INestApplication<App>
  let organizationId: string

  beforeAll(async () => {
    database = useTestDatabase()
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile()
    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  })

  beforeEach(async () => {
    await emptyTables(database)
    organizationId = await insertOrganization(database)
  })

  afterAll(async () => {
    await app?.close()
    await database?.end()
  })

  function newCourse(changes: Record<string, string> = {}) {
    return {
      organization_id: organizationId,
      name: 'Francés A2',
      acronym: 'A2',
      start_at: '2026-01-01T09:00:00.000Z',
      end_at: '2026-06-30T18:00:00.000Z',
      contract_address: '0x0000000000000000000000000000000000000001',
      ...changes,
    }
  }

  async function createCourse(
    changes: Record<string, string> = {},
  ): Promise<{ id: string }> {
    const response = await request(app.getHttpServer())
      .post('/course')
      .send(newCourse(changes))
      .expect(201)
    return response.body as { id: string }
  }

  describe('lo que no cambia', () => {
    it('crea un curso y devuelve las fechas en UTC', async () => {
      const response = await request(app.getHttpServer())
        .post('/course')
        .send(
          newCourse({
            start_at: '2026-01-01T10:00:00+01:00',
            end_at: '2026-06-30T20:00:00+02:00',
          }),
        )
        .expect(201)

      expect(response.body).toEqual({ ...newCourse(), id: expect.any(String) })
    })

    it('lista los cursos y devuelve uno por su id', async () => {
      const created = await createCourse()

      await request(app.getHttpServer())
        .get('/course')
        .expect(200)
        .expect([created])
      await request(app.getHttpServer())
        .get(`/course/${created.id}`)
        .expect(200)
        .expect(created)
    })

    it('responde 404 con un id que no existe', async () => {
      const notFound = { message: 'Not Found', statusCode: 404 }

      await request(app.getHttpServer())
        .get(`/course/${UNKNOWN_ID}`)
        .expect(404, notFound)
      await request(app.getHttpServer())
        .patch(`/course/${UNKNOWN_ID}`)
        .send({ name: 'Otro nombre' })
        .expect(404, notFound)
      await request(app.getHttpServer())
        .delete(`/course/${UNKNOWN_ID}`)
        .expect(404, notFound)
    })

    it('responde 404 si la organización no existe', async () => {
      await request(app.getHttpServer())
        .post('/course')
        .send(newCourse({ organization_id: UNKNOWN_ID }))
        .expect(404, { message: 'Not Found', statusCode: 404 })
    })

    it('responde 409 con siglas o dirección repetidas', async () => {
      await createCourse()
      const conflict = { message: 'Conflict', statusCode: 409 }

      await request(app.getHttpServer())
        .post('/course')
        .send(
          newCourse({
            contract_address: '0x0000000000000000000000000000000000000002',
          }),
        )
        .expect(409, conflict)
      await request(app.getHttpServer())
        .post('/course')
        .send(newCourse({ acronym: 'B1' }))
        .expect(409, conflict)
    })

    it('cambia solo los campos enviados', async () => {
      const created = await createCourse()

      await request(app.getHttpServer())
        .patch(`/course/${created.id}`)
        .send({ name: 'Francés B1' })
        .expect(200, { ...created, name: 'Francés B1' })
    })

    it('responde 409 si el cambio repite las siglas de otro curso', async () => {
      await createCourse()
      const second = await createCourse({
        acronym: 'B1',
        contract_address: '0x0000000000000000000000000000000000000002',
      })

      await request(app.getHttpServer())
        .patch(`/course/${second.id}`)
        .send({ acronym: 'A2' })
        .expect(409)
    })

    it('borra un curso sin matrículas', async () => {
      const created = await createCourse()

      await request(app.getHttpServer())
        .delete(`/course/${created.id}`)
        .expect(204)

      expect(await countRows(database, 'course')).toBe(0)
    })
  })

  describe('las reglas de data-access/postgres', () => {
    const badRequest = { message: 'Bad Request', statusCode: 400 }

    it('DELETE de un curso con matrículas borra el curso y las matrículas', async () => {
      const created = await createCourse()
      await enrollNewStudent(database, created.id)

      await request(app.getHttpServer())
        .delete(`/course/${created.id}`)
        .expect(204)

      expect(await countRows(database, 'course')).toBe(0)
      expect(await countRows(database, 'person_course')).toBe(0)
    })

    it('un end_at no posterior a start_at responde 400 y no escribe', async () => {
      await request(app.getHttpServer())
        .post('/course')
        .send(newCourse({ end_at: '2026-01-01T09:00:00.000Z' }))
        .expect(400, badRequest)
      expect(await countRows(database, 'course')).toBe(0)

      const created = await createCourse()
      await request(app.getHttpServer())
        .patch(`/course/${created.id}`)
        .send({ end_at: '2025-01-01T09:00:00.000Z' })
        .expect(400, badRequest)
      await request(app.getHttpServer())
        .get(`/course/${created.id}`)
        .expect(200, created)
    })

    it('una fecha sin zona horaria responde 400', async () => {
      await request(app.getHttpServer())
        .post('/course')
        .send(newCourse({ start_at: '2026-01-01T09:00:00' }))
        .expect(400, badRequest)

      const created = await createCourse()
      await request(app.getHttpServer())
        .patch(`/course/${created.id}`)
        .send({ start_at: '2026-01-01T09:00:00' })
        .expect(400, badRequest)
    })

    it('un PATCH vacío responde 400, exista o no el curso', async () => {
      const created = await createCourse()

      await request(app.getHttpServer())
        .patch(`/course/${created.id}`)
        .send({})
        .expect(400, badRequest)
      await request(app.getHttpServer())
        .patch(`/course/${UNKNOWN_ID}`)
        .send({})
        .expect(400, badRequest)
    })

    it('contract_address se guarda en minúsculas', async () => {
      const response = await request(app.getHttpServer())
        .post('/course')
        .send(
          newCourse({
            contract_address: '0xABCDEF0000000000000000000000000000000001',
          }),
        )
        .expect(201)

      expect(response.body.contract_address).toBe(
        '0xabcdef0000000000000000000000000000000001',
      )
    })
  })
})
