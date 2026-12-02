import { ConflictError, NotFoundError } from '@atempo/errors'
import { INestApplication } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'
import { PersonRecord, PersonRepository } from '../src/person/person.repository'

const UNKNOWN_UUID = '22222222-2222-2222-2222-222222222222'

describe('Person (e2e)', () => {
  let app: INestApplication<App>

  async function initApp(
    persons: Partial<PersonRepository> = {},
  ): Promise<void> {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PersonRepository)
      .useValue(persons)
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  }

  afterEach(async () => {
    await app?.close()
  })

  it('GET /person returns rows from the query layer', async () => {
    const rows: PersonRecord[] = [
      {
        id: '11111111-1111-1111-1111-111111111111',
        identification_document: '12345678A',
        email: 'ada@example.test',
        first_name: 'Ada',
        last_name: 'López',
        birth_date: '2000-01-15',
        phone: '+34600000000',
      },
    ]

    await initApp({ retrieveAllPersons: async () => rows })

    await request(app.getHttpServer()).get('/person').expect(200).expect(rows)
  })

  it('GET /person returns 503 when PostgreSQL fails', async () => {
    await initApp({
      retrieveAllPersons: async () => {
        throw new Error('connection refused')
      },
    })

    await request(app.getHttpServer()).get('/person').expect(503)
  })

  it('GET /person/:id returns 400 when the id is not a UUID', async () => {
    await initApp()

    await request(app.getHttpServer()).get('/person/abc').expect(400)
  })

  it('GET /person/:id returns the row from the query layer', async () => {
    const row: PersonRecord = {
      id: UNKNOWN_UUID,
      identification_document: '12345678Z',
      email: 'ana@example.test',
      first_name: 'Ana',
      last_name: 'Pérez',
      birth_date: null,
      phone: null,
    }

    await initApp({ retrievePersonById: async () => row })

    await request(app.getHttpServer())
      .get(`/person/${UNKNOWN_UUID}`)
      .expect(200)
      .expect(row)
  })

  it('GET /person/:id returns 404 when there is no row', async () => {
    await initApp({ retrievePersonById: async () => null })

    await request(app.getHttpServer())
      .get(`/person/${UNKNOWN_UUID}`)
      .expect(404)
  })

  it('GET /person/:id returns 503 when PostgreSQL fails', async () => {
    await initApp({
      retrievePersonById: async () => {
        throw new Error('connection refused')
      },
    })

    await request(app.getHttpServer())
      .get(`/person/${UNKNOWN_UUID}`)
      .expect(503)
  })

  describe('escritura', () => {
    const newPersonBody = {
      identification_document: '87654321B',
      email: 'Grace@Example.test',
      first_name: 'Grace',
      last_name: 'Hopper',
      birth_date: '1990-12-09',
      phone: '+34611111111',
    }
    const storedPerson: PersonRecord = {
      ...newPersonBody,
      id: UNKNOWN_UUID,
      email: 'grace@example.test',
    }

    describe('POST /person', () => {
      it('responde 201 con las siete columnas', async () => {
        const addPerson = jest.fn(async () => storedPerson)
        await initApp({ addPerson })

        await request(app.getHttpServer())
          .post('/person')
          .send(newPersonBody)
          .expect(201, storedPerson)
        expect(addPerson).toHaveBeenCalledWith(newPersonBody)
      })

      it('entrega birth_date y phone ausentes como null', async () => {
        const addPerson = jest.fn(async () => storedPerson)
        await initApp({ addPerson })

        await request(app.getHttpServer())
          .post('/person')
          .send({
            identification_document: '87654321B',
            email: 'grace@example.test',
            first_name: 'Grace',
            last_name: 'Hopper',
          })
          .expect(201)
        expect(addPerson).toHaveBeenCalledWith({
          identification_document: '87654321B',
          email: 'grace@example.test',
          first_name: 'Grace',
          last_name: 'Hopper',
          birth_date: null,
          phone: null,
        })
      })

      it('admite null en birth_date y phone', async () => {
        const addPerson = jest.fn(async () => storedPerson)
        await initApp({ addPerson })

        await request(app.getHttpServer())
          .post('/person')
          .send({ ...newPersonBody, birth_date: null, phone: null })
          .expect(201)
        expect(addPerson).toHaveBeenCalledWith({
          ...newPersonBody,
          birth_date: null,
          phone: null,
        })
      })

      it('recorta los espacios de documento, nombre y apellido', async () => {
        const addPerson = jest.fn(async () => storedPerson)
        await initApp({ addPerson })

        await request(app.getHttpServer())
          .post('/person')
          .send({
            ...newPersonBody,
            identification_document: '  87654321B ',
            first_name: ' Grace  ',
            last_name: '  Hopper',
          })
          .expect(201)
        expect(addPerson).toHaveBeenCalledWith(newPersonBody)
      })

      it('no acepta el id del cuerpo', async () => {
        const addPerson = jest.fn(async () => storedPerson)
        await initApp({ addPerson })

        await request(app.getHttpServer())
          .post('/person')
          .send({
            ...newPersonBody,
            id: '33333333-3333-4333-8333-333333333333',
          })
          .expect(201)
        expect(addPerson).toHaveBeenCalledWith(newPersonBody)
      })

      it.each(['identification_document', 'email', 'first_name', 'last_name'])(
        'responde 400 si %s falta, está vacío o es null',
        async (field) => {
          const addPerson = jest.fn(async () => storedPerson)
          await initApp({ addPerson })
          const withoutField: Record<string, unknown> = { ...newPersonBody }
          delete withoutField[field]

          await request(app.getHttpServer())
            .post('/person')
            .send(withoutField)
            .expect(400)
          await request(app.getHttpServer())
            .post('/person')
            .send({ ...newPersonBody, [field]: '' })
            .expect(400)
          await request(app.getHttpServer())
            .post('/person')
            .send({ ...newPersonBody, [field]: null })
            .expect(400)
          expect(addPerson).not.toHaveBeenCalled()
        },
      )

      it.each(['identification_document', 'first_name', 'last_name'])(
        'responde 400 si %s solo tiene espacios',
        async (field) => {
          const addPerson = jest.fn(async () => storedPerson)
          await initApp({ addPerson })

          await request(app.getHttpServer())
            .post('/person')
            .send({ ...newPersonBody, [field]: '   ' })
            .expect(400)
          expect(addPerson).not.toHaveBeenCalled()
        },
      )

      it.each([
        ['identification_document', 123],
        ['email', 123],
        ['first_name', 123],
        ['last_name', ['Hopper']],
        ['birth_date', 19901209],
        ['phone', 600000000],
      ])('responde 400 si %s no es texto', async (field, value) => {
        const addPerson = jest.fn(async () => storedPerson)
        await initApp({ addPerson })

        await request(app.getHttpServer())
          .post('/person')
          .send({ ...newPersonBody, [field]: value })
          .expect(400)
        expect(addPerson).not.toHaveBeenCalled()
      })

      it('responde 409 si el email o el documento ya existen', async () => {
        await initApp({
          addPerson: async () => {
            throw new ConflictError('ya existe', { id: 'person.email.taken' })
          },
        })

        await request(app.getHttpServer())
          .post('/person')
          .send(newPersonBody)
          .expect(409)
      })

      it('responde 503 si PostgreSQL falla', async () => {
        await initApp({
          addPerson: async () => {
            throw new Error('connection refused')
          },
        })

        await request(app.getHttpServer())
          .post('/person')
          .send(newPersonBody)
          .expect(503)
      })
    })

    describe('PATCH /person/:id', () => {
      it('responde 200 con las siete columnas', async () => {
        const modifyPerson = jest.fn(async () => storedPerson)
        await initApp({ modifyPerson })

        await request(app.getHttpServer())
          .patch(`/person/${UNKNOWN_UUID}`)
          .send({ phone: '+34611111111' })
          .expect(200, storedPerson)
        expect(modifyPerson).toHaveBeenCalledWith(UNKNOWN_UUID, {
          phone: '+34611111111',
        })
      })

      it('entrega al paquete solo los campos recibidos', async () => {
        const modifyPerson = jest.fn(async () => storedPerson)
        await initApp({ modifyPerson })

        await request(app.getHttpServer())
          .patch(`/person/${UNKNOWN_UUID}`)
          .send({ first_name: 'Grace', email: 'Grace@Example.test' })
          .expect(200)
        expect(modifyPerson).toHaveBeenCalledWith(UNKNOWN_UUID, {
          first_name: 'Grace',
          email: 'Grace@Example.test',
        })
      })

      it('entrega null de birth_date y phone al paquete', async () => {
        const modifyPerson = jest.fn(async () => storedPerson)
        await initApp({ modifyPerson })

        await request(app.getHttpServer())
          .patch(`/person/${UNKNOWN_UUID}`)
          .send({ birth_date: null, phone: null })
          .expect(200)
        expect(modifyPerson).toHaveBeenCalledWith(UNKNOWN_UUID, {
          birth_date: null,
          phone: null,
        })
      })

      it('recorta los espacios de documento, nombre y apellido', async () => {
        const modifyPerson = jest.fn(async () => storedPerson)
        await initApp({ modifyPerson })

        await request(app.getHttpServer())
          .patch(`/person/${UNKNOWN_UUID}`)
          .send({
            identification_document: ' 87654321B ',
            first_name: ' Grace ',
            last_name: ' Hopper ',
          })
          .expect(200)
        expect(modifyPerson).toHaveBeenCalledWith(UNKNOWN_UUID, {
          identification_document: '87654321B',
          first_name: 'Grace',
          last_name: 'Hopper',
        })
      })

      it('no acepta el id del cuerpo', async () => {
        const modifyPerson = jest.fn(async () => storedPerson)
        await initApp({ modifyPerson })

        await request(app.getHttpServer())
          .patch(`/person/${UNKNOWN_UUID}`)
          .send({ id: '33333333-3333-4333-8333-333333333333', phone: '1' })
          .expect(200)
        expect(modifyPerson).toHaveBeenCalledWith(UNKNOWN_UUID, { phone: '1' })
      })

      it.each(['identification_document', 'email', 'first_name', 'last_name'])(
        'responde 400 si %s es null o está vacío',
        async (field) => {
          const modifyPerson = jest.fn(async () => storedPerson)
          await initApp({ modifyPerson })

          await request(app.getHttpServer())
            .patch(`/person/${UNKNOWN_UUID}`)
            .send({ [field]: null })
            .expect(400)
          await request(app.getHttpServer())
            .patch(`/person/${UNKNOWN_UUID}`)
            .send({ [field]: '' })
            .expect(400)
          expect(modifyPerson).not.toHaveBeenCalled()
        },
      )

      it.each(['identification_document', 'first_name', 'last_name'])(
        'responde 400 si %s solo tiene espacios',
        async (field) => {
          const modifyPerson = jest.fn(async () => storedPerson)
          await initApp({ modifyPerson })

          await request(app.getHttpServer())
            .patch(`/person/${UNKNOWN_UUID}`)
            .send({ [field]: '   ' })
            .expect(400)
          expect(modifyPerson).not.toHaveBeenCalled()
        },
      )

      it.each([
        ['identification_document', 123],
        ['email', 123],
        ['first_name', 123],
        ['last_name', true],
        ['birth_date', 19901209],
        ['phone', 600000000],
      ])('responde 400 si %s no es texto', async (field, value) => {
        const modifyPerson = jest.fn(async () => storedPerson)
        await initApp({ modifyPerson })

        await request(app.getHttpServer())
          .patch(`/person/${UNKNOWN_UUID}`)
          .send({ [field]: value })
          .expect(400)
        expect(modifyPerson).not.toHaveBeenCalled()
      })

      it('responde 400 si el id no es un UUID', async () => {
        const modifyPerson = jest.fn(async () => storedPerson)
        await initApp({ modifyPerson })

        await request(app.getHttpServer())
          .patch('/person/abc')
          .send({ phone: '1' })
          .expect(400)
        expect(modifyPerson).not.toHaveBeenCalled()
      })

      it('responde 404 si la persona no existe', async () => {
        await initApp({
          modifyPerson: async () => {
            throw new NotFoundError('no existe', { id: 'person.missing' })
          },
        })

        await request(app.getHttpServer())
          .patch(`/person/${UNKNOWN_UUID}`)
          .send({ phone: '1' })
          .expect(404)
      })

      it('responde 409 si el email o el documento son de otra persona', async () => {
        await initApp({
          modifyPerson: async () => {
            throw new ConflictError('ya existe', { id: 'person.email.taken' })
          },
        })

        await request(app.getHttpServer())
          .patch(`/person/${UNKNOWN_UUID}`)
          .send({ email: 'otra@example.test' })
          .expect(409)
      })

      it('responde 503 si PostgreSQL falla', async () => {
        await initApp({
          modifyPerson: async () => {
            throw new Error('connection refused')
          },
        })

        await request(app.getHttpServer())
          .patch(`/person/${UNKNOWN_UUID}`)
          .send({ phone: '1' })
          .expect(503)
      })
    })

    describe('DELETE /person/:id', () => {
      it('responde 204 y borra por el id de la ruta', async () => {
        const removePerson = jest.fn(async () => undefined)
        await initApp({ removePerson })

        await request(app.getHttpServer())
          .delete(`/person/${UNKNOWN_UUID}`)
          .expect(204)
        expect(removePerson).toHaveBeenCalledWith(UNKNOWN_UUID)
      })

      it('responde 400 si el id no es un UUID', async () => {
        const removePerson = jest.fn(async () => undefined)
        await initApp({ removePerson })

        await request(app.getHttpServer()).delete('/person/abc').expect(400)
        expect(removePerson).not.toHaveBeenCalled()
      })

      it('responde 404 si la persona no existe', async () => {
        await initApp({
          removePerson: async () => {
            throw new NotFoundError('no existe', { id: 'person.missing' })
          },
        })

        await request(app.getHttpServer())
          .delete(`/person/${UNKNOWN_UUID}`)
          .expect(404)
      })

      it('responde 409 si la persona no se puede borrar', async () => {
        await initApp({
          removePerson: async () => {
            throw new ConflictError('protegida', { id: 'person.protected' })
          },
        })

        await request(app.getHttpServer())
          .delete(`/person/${UNKNOWN_UUID}`)
          .expect(409)
      })

      it('responde 503 si PostgreSQL falla', async () => {
        await initApp({
          removePerson: async () => {
            throw new Error('connection refused')
          },
        })

        await request(app.getHttpServer())
          .delete(`/person/${UNKNOWN_UUID}`)
          .expect(503)
      })
    })
  })
})
