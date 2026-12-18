import { INestApplication } from '@nestjs/common'
import { Pool } from 'pg'
import request from 'supertest'
import { App } from 'supertest/types'
import { startApp } from './test-app'
import {
  countRows,
  emptyTables,
  enrollNewStudent,
  insertCourse,
  insertOrganization,
  insertPerson,
  useTestDatabase,
} from './test-database'

const UNKNOWN_ID = '22222222-2222-4222-8222-222222222222'
const badRequest = { message: 'Bad Request', statusCode: 400 }
const notFound = { message: 'Not Found', statusCode: 404 }
const conflict = { message: 'Conflict', statusCode: 409 }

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

  function newOrganization(changes: Record<string, unknown> = {}) {
    return {
      name: 'Academia Horizonte',
      tax_id: 'B12345678',
      admin: {
        identification_document: '12345678A',
        email: '  Ada@Example.TEST ',
        first_name: 'Ada',
        last_name: 'López',
        birth_date: null,
        phone: null,
      },
      ...changes,
    }
  }

  /** Espera a que alguna consulta de esta base quede detenida por un bloqueo. */
  async function waitForBlockedQuery(): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt++) {
      const result = await database.query(
        `SELECT 1 FROM pg_stat_activity
WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      )
      if (result.rows.length > 0) {
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error('Ninguna consulta quedó esperando un bloqueo')
  }

  async function countRoles(role: string): Promise<number> {
    const result = await database.query<{ total: string }>(
      'SELECT count(*) AS total FROM person_role WHERE role = $1',
      [role],
    )
    return Number(result.rows[0]!.total)
  }

  it('GET /organization/:id returns the stored row, also with an uppercase id', async () => {
    const id = await insertOrganization(database)
    const stored = { id, name: 'Academia de prueba', tax_id: 'B00000001' }

    await request(app.getHttpServer())
      .get(`/organization/${id}`)
      .expect(200, stored)
    await request(app.getHttpServer())
      .get(`/organization/${id.toUpperCase()}`)
      .expect(200, stored)
  })

  it('GET /organization/:id returns 404 for an unknown id', async () => {
    await request(app.getHttpServer())
      .get(`/organization/${UNKNOWN_ID}`)
      .expect(404, notFound)
  })

  it('POST /organization stores the admin with organization_admin and a normalized email', async () => {
    const response = await request(app.getHttpServer())
      .post('/organization')
      .send(newOrganization())
      .expect(201)

    expect(response.body).toEqual({
      organization: {
        id: expect.any(String),
        name: 'Academia Horizonte',
        tax_id: 'B12345678',
      },
      admin: {
        id: expect.any(String),
        identification_document: '12345678A',
        email: 'ada@example.test',
        first_name: 'Ada',
        last_name: 'López',
        birth_date: null,
        phone: null,
      },
    })
    const role = await database.query<{ role: string }>(
      'SELECT role FROM person_role WHERE person_id = $1',
      [response.body.admin.id],
    )
    expect(role.rows).toEqual([{ role: 'organization_admin' }])
    expect(await countRows(database, 'organization')).toBe(1)
    expect(await countRows(database, 'person')).toBe(1)
  })

  it('POST /organization keeps birth_date and phone when they are sent', async () => {
    const body = newOrganization()
    const response = await request(app.getHttpServer())
      .post('/organization')
      .send({
        ...body,
        admin: {
          ...body.admin,
          birth_date: '1990-12-09',
          phone: '+34600000000',
        },
      })
      .expect(201)

    expect(response.body.admin.birth_date).toBe('1990-12-09')
    expect(response.body.admin.phone).toBe('+34600000000')
  })

  describe('POST /organization returns 409 for a repeated tax_id, document or email and creates nothing', () => {
    async function seedExisting(): Promise<void> {
      await request(app.getHttpServer())
        .post('/organization')
        .send(newOrganization())
        .expect(201)
    }

    it.each([
      [
        'tax_id',
        { tax_id: 'b12345678' },
        { identification_document: '99999999Z', email: 'otra@example.test' },
      ],
      [
        'document',
        { tax_id: 'B99999999' },
        { identification_document: '12345678a', email: 'otra@example.test' },
      ],
      [
        'email',
        { tax_id: 'B99999999' },
        { identification_document: '99999999Z', email: 'ADA@example.test' },
      ],
    ])('same %s with other capitals', async (_name, organization, admin) => {
      await seedExisting()
      const body = newOrganization()

      await request(app.getHttpServer())
        .post('/organization')
        .send({ ...body, ...organization, admin: { ...body.admin, ...admin } })
        .expect(409, conflict)

      expect(await countRows(database, 'organization')).toBe(1)
      expect(await countRows(database, 'person')).toBe(1)
      expect(await countRoles('organization_admin')).toBe(1)
    })
  })

  it('POST /organization returns 400 for an invalid birth_date', async () => {
    const body = newOrganization()

    for (const birthDate of ['1990-1-9', '09/12/1990', '1991-02-29']) {
      await request(app.getHttpServer())
        .post('/organization')
        .send({ ...body, admin: { ...body.admin, birth_date: birthDate } })
        .expect(400, badRequest)
    }

    expect(await countRows(database, 'organization')).toBe(0)
    expect(await countRows(database, 'person')).toBe(0)
    expect(await countRows(database, 'person_role')).toBe(0)
  })

  it('POST /organization returns 400 without admin and creates nothing', async () => {
    const withoutAdmin: Record<string, unknown> = newOrganization()
    delete withoutAdmin.admin

    await request(app.getHttpServer())
      .post('/organization')
      .send(withoutAdmin)
      .expect(400)
    await request(app.getHttpServer())
      .post('/organization')
      .send({ ...withoutAdmin, admin: null })
      .expect(400)

    expect(await countRows(database, 'organization')).toBe(0)
    expect(await countRows(database, 'person')).toBe(0)
  })

  it('PATCH /organization/:id keeps the absent field', async () => {
    const id = await insertOrganization(database)

    await request(app.getHttpServer())
      .patch(`/organization/${id}`)
      .send({ name: 'Academia Nueva' })
      .expect(200, { id, name: 'Academia Nueva', tax_id: 'B00000001' })
    await request(app.getHttpServer())
      .patch(`/organization/${id}`)
      .send({ tax_id: 'B00000009' })
      .expect(200, { id, name: 'Academia Nueva', tax_id: 'B00000009' })
    await request(app.getHttpServer())
      .get(`/organization/${id}`)
      .expect(200, { id, name: 'Academia Nueva', tax_id: 'B00000009' })
  })

  it('PATCH /organization/:id does not lose a change committed by another connection', async () => {
    const id = await insertOrganization(database)
    const otherConnection = await database.connect()

    try {
      // La otra conexión cambia el nombre y deja la transacción abierta.
      await otherConnection.query('BEGIN')
      await otherConnection.query(
        "UPDATE organization SET name = 'Academia Nueva' WHERE id = $1",
        [id],
      )
      // then() envía la petición ya, sin esperar su respuesta.
      const patch = request(app.getHttpServer())
        .patch(`/organization/${id}`)
        .send({ tax_id: 'B00000009' })
        .then((response) => response)
      await waitForBlockedQuery()
      await otherConnection.query('COMMIT')

      expect((await patch).status).toBe(200)
    } finally {
      // Después de un COMMIT, este ROLLBACK no hace nada.
      await otherConnection.query('ROLLBACK')
      otherConnection.release()
    }

    await request(app.getHttpServer())
      .get(`/organization/${id}`)
      .expect(200, { id, name: 'Academia Nueva', tax_id: 'B00000009' })
  })

  it('PATCH /organization/:id returns 400 without changes even if the id does not exist', async () => {
    const id = await insertOrganization(database)

    for (const body of [
      {},
      { id: UNKNOWN_ID },
      { name: '' },
      { tax_id: null },
    ]) {
      await request(app.getHttpServer())
        .patch(`/organization/${id}`)
        .send(body)
        .expect(400)
      await request(app.getHttpServer())
        .patch(`/organization/${UNKNOWN_ID}`)
        .send(body)
        .expect(400)
    }

    await request(app.getHttpServer())
      .get(`/organization/${id}`)
      .expect(200, { id, name: 'Academia de prueba', tax_id: 'B00000001' })
  })

  it('PATCH /organization/:id returns 404 for an unknown id', async () => {
    await request(app.getHttpServer())
      .patch(`/organization/${UNKNOWN_ID}`)
      .send({ name: 'Nueva' })
      .expect(404, notFound)
  })

  it('PATCH /organization/:id returns 409 for a tax_id used by another organization', async () => {
    const first = await insertOrganization(database)
    const second = await database.query<{ id: string }>(
      `INSERT INTO organization (name, tax_id) VALUES ('Otra', 'B00000002') RETURNING id`,
    )

    await request(app.getHttpServer())
      .patch(`/organization/${second.rows[0]!.id}`)
      .send({ tax_id: 'b00000001', name: 'No debe cambiar' })
      .expect(409, conflict)

    await request(app.getHttpServer())
      .get(`/organization/${second.rows[0]!.id}`)
      .expect(200, {
        id: second.rows[0]!.id,
        name: 'Otra',
        tax_id: 'B00000002',
      })
    await request(app.getHttpServer())
      .patch(`/organization/${first}`)
      .send({ tax_id: 'B00000001' })
      .expect(200)
  })

  it('DELETE /organization/:id removes courses and enrollments and keeps persons and the admin role', async () => {
    const organizationId = await insertOrganization(database)
    const courseId = await insertCourse(database, organizationId)
    await enrollNewStudent(database, courseId)
    const adminId = await insertPerson(database, 'organization_admin')
    const otherOrganization = await database.query<{ id: string }>(
      `INSERT INTO organization (name, tax_id) VALUES ('Otra', 'B00000002') RETURNING id`,
    )

    await request(app.getHttpServer())
      .delete(`/organization/${organizationId}`)
      .expect(204)

    expect(await countRows(database, 'organization')).toBe(1)
    expect(await countRows(database, 'course')).toBe(0)
    expect(await countRows(database, 'person_course')).toBe(0)
    expect(await countRows(database, 'person')).toBe(2)
    expect(await countRoles('organization_admin')).toBe(1)
    await request(app.getHttpServer())
      .get(`/organization/${otherOrganization.rows[0]!.id}`)
      .expect(200)
    // CB-07: las reglas del paquete impiden borrar al administrador.
    await request(app.getHttpServer())
      .delete(`/person/${adminId}`)
      .expect(409, conflict)
  })

  it('DELETE /organization/:id rolls everything back if a later step fails', async () => {
    const organizationId = await insertOrganization(database)
    const courseId = await insertCourse(database, organizationId)
    await enrollNewStudent(database, courseId)
    // Falla el último DELETE, cuando matrículas y cursos ya se han borrado.
    await database.query(`CREATE FUNCTION fail_organization_delete() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced failure'; END $$`)

    try {
      await database.query(`CREATE TRIGGER fail_organization_delete
BEFORE DELETE ON organization
FOR EACH ROW EXECUTE FUNCTION fail_organization_delete()`)

      await request(app.getHttpServer())
        .delete(`/organization/${organizationId}`)
        .expect(503)
    } finally {
      await database.query('DROP FUNCTION fail_organization_delete() CASCADE')
    }

    expect(await countRows(database, 'organization')).toBe(1)
    expect(await countRows(database, 'course')).toBe(1)
    expect(await countRows(database, 'person_course')).toBe(1)
  })

  it('DELETE /organization/:id returns 404 for an unknown id', async () => {
    await request(app.getHttpServer())
      .delete(`/organization/${UNKNOWN_ID}`)
      .expect(404, notFound)
  })

  it('returns 400 for an id that is not a UUID', async () => {
    await request(app.getHttpServer()).get('/organization/abc').expect(400)
    await request(app.getHttpServer())
      .patch('/organization/abc')
      .send({ name: 'Nueva' })
      .expect(400)
    await request(app.getHttpServer()).delete('/organization/abc').expect(400)
  })
})
