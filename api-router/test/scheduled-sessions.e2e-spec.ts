import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { IdentityProvider } from '../src/auth/identity-provider'
import { configureApp } from '../src/configure-app'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import {
  adminAuthorization as auth,
  createDirectoryTestingSdk,
  directoryTestIdentity,
} from './directory-test-identity'

const firstAdmin = {
  name: 'Organización de prueba',
  tax_id: 'B87654321',
  first_name: 'Ventura',
  last_name: 'Rodríguez',
  identification_document: '12345678A',
  email: 'profesor@atempo.test',
}
const classBody = {
  name: 'Inglés B1',
  acronym: 'B1',
  start_at: '2026-01-01T09:00:00.000Z',
  end_at: '2026-12-30T18:00:00.000Z',
  contract_address: '0x0000000000000000000000000000000000000001',
}
const sessionBody = {
  date: '2026-12-11',
  start_time: '10:00',
  end_time: '11:00',
  room: 'Aula 1',
}

describe('Scheduled sessions HTTP (e2e)', () => {
  let app: INestApplication<App>
  let courseUrl: string
  let sessionsUrl: string

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ATEMPO_SDK)
      .useValue(createDirectoryTestingSdk())
      .overrideProvider(IdentityProvider)
      .useValue(directoryTestIdentity)
      .compile()

    app = moduleRef.createNestApplication()
    configureApp(app)
    await app.init()

    const organization = await request(app.getHttpServer())
      .post('/organizations')
      .set(auth)
      .send(firstAdmin)
      .expect(201)
    const coursesUrl = `/organizations/${organization.body.organization.id}/courses`
    const course = await request(app.getHttpServer())
      .post(coursesUrl)
      .set(auth)
      .send(classBody)
      .expect(201)
    courseUrl = `${coursesUrl}/${course.body.id}`
    sessionsUrl = `${courseUrl}/scheduled-sessions`
  })

  afterEach(async () => {
    await app.close()
  })

  it('creates, retries, edits and removes a scheduled session', async () => {
    const server = request(app.getHttpServer())
    const created = await server
      .post(sessionsUrl)
      .set(auth)
      .send(sessionBody)
      .expect(201)
    const path = `${sessionsUrl}/${created.body.id}`

    await server
      .post(sessionsUrl)
      .set(auth)
      .send(sessionBody)
      .expect(201)
      .expect(created.body)
    await server
      .post(sessionsUrl)
      .set(auth)
      .send({ ...sessionBody, room: 'Otra aula' })
      .expect(409)
    await server.get(sessionsUrl).set(auth).expect(200).expect([created.body])

    const edited = { ...created.body, room: 'Aula 2' }
    await server
      .patch(path)
      .set(auth)
      .send({ ...sessionBody, room: 'Aula 2' })
      .expect(200)
      .expect(edited)
    await server.get(sessionsUrl).set(auth).expect(200).expect([edited])
    await server.delete(path).set(auth).expect(204)
    await server.get(sessionsUrl).set(auth).expect(200).expect([])
    await server.delete(path).set(auth).expect(404)
  })

  it('validates the whole batch and skips occupied dates when the input is retried', async () => {
    const server = request(app.getHttpServer())
    const batch = {
      start_time: sessionBody.start_time,
      end_time: sessionBody.end_time,
      room: sessionBody.room,
    }

    await server
      .post(`${sessionsUrl}/batch`)
      .set(auth)
      .send({ ...batch, dates: ['2026-12-11', '2026-02-29'] })
      .expect(400)
    await server
      .post(`${sessionsUrl}/batch`)
      .set(auth)
      .send({ ...batch, dates: ['2026-12-11', '2026-12-11'] })
      .expect(400)
    await server
      .post(`${sessionsUrl}/batch`)
      .set(auth)
      .send({ ...batch, dates: Array(367).fill('2026-12-11') as string[] })
      .expect(400)
    await server.get(sessionsUrl).set(auth).expect(200).expect([])

    await server
      .post(sessionsUrl)
      .set(auth)
      .send({ ...sessionBody, room: 'Aula ocupada' })
      .expect(201)
    const data = { ...batch, dates: ['2026-12-11', '2026-12-18'] }
    const created = await server
      .post(`${sessionsUrl}/batch`)
      .set(auth)
      .send(data)
      .expect(201)
    expect(created.body).toMatchObject({
      sessions: [{ ...batch, date: '2026-12-18' }],
      candidate_count: 2,
      skipped_count: 1,
    })

    await server
      .post(`${sessionsUrl}/batch`)
      .set(auth)
      .send(data)
      .expect(201)
      .expect({
        sessions: [],
        candidate_count: 2,
        skipped_count: 2,
      })
    await server.delete(courseUrl).set(auth).expect(204)
    await server.get(sessionsUrl).set(auth).expect(404)
  })
})
