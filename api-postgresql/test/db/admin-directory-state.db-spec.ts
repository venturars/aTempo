import { INestApplication } from '@nestjs/common'
import { Pool } from 'pg'
import request from 'supertest'
import { App } from 'supertest/types'
import { startApp } from './test-app'
import { useTestDatabase } from './test-database'

const statePath = '/internal/admin-directory-state'
const serviceToken = 'admin-directory-db-test'
const serviceHeaders = { Authorization: `Bearer ${serviceToken}` }
const organizationId = '497f515e-7359-423a-bacb-d06037b8c2bd'
const planningCourse = {
  id: '497f515e-7359-423a-bacb-d06037b8c2be',
  organizationId,
  name: 'Inglés B1',
  teacherId: '497f515e-7359-423a-bacb-d06037b8c2bf',
  studentIds: [],
}

function directoryState(name: string) {
  return {
    version: 1,
    organizations: [{ id: organizationId, name, taxId: 'B87654321' }],
    people: [],
    courses: [],
    enrollments: [],
    planningCourses: [],
    sessions: [],
  }
}

describe('Directorio admin contra PostgreSQL', () => {
  let app: INestApplication<App> | undefined
  let database: Pool
  let originalToken: string | undefined

  async function resetDirectory() {
    await database.query(
      'TRUNCATE admin_directory_record; UPDATE admin_directory_revision SET revision = 0',
    )
  }

  beforeAll(() => {
    database = useTestDatabase()
    originalToken = process.env.ATEMPO_ADMIN_STATE_TOKEN
    process.env.ATEMPO_ADMIN_STATE_TOKEN = serviceToken
  })

  beforeEach(async () => {
    await resetDirectory()
    app = await startApp()
  })

  afterEach(async () => {
    await app?.close()
    app = undefined
    process.env.ATEMPO_ADMIN_STATE_TOKEN = serviceToken
  })

  afterAll(async () => {
    if (originalToken === undefined) delete process.env.ATEMPO_ADMIN_STATE_TOKEN
    else process.env.ATEMPO_ADMIN_STATE_TOKEN = originalToken
    try {
      await resetDirectory()
    } finally {
      await database.end()
    }
  })

  it('solo permite leer y confirmar el estado con la credencial del servicio', async () => {
    const api = request(app!.getHttpServer())
    await api.get(statePath).expect(401)
    await api
      .put(statePath)
      .set('Authorization', 'Bearer incorrecta')
      .send({ revision: 0, state: directoryState('Sin autorización') })
      .expect(401)
    await api.get(statePath).set(serviceHeaders).expect(200, {
      revision: 0,
      state: null,
    })
    delete process.env.ATEMPO_ADMIN_STATE_TOKEN
    await api.get(statePath).set(serviceHeaders).expect(503)
  })

  it('recupera un estado confirmado tras reiniciar la API y conserva solo la revisión ganadora', async () => {
    const original = directoryState('Academia original')
    await request(app!.getHttpServer())
      .put(statePath)
      .set(serviceHeaders)
      .send({ revision: 0, state: original })
      .expect(204)

    await app!.close()
    app = undefined
    app = await startApp()
    const api = request(app.getHttpServer())
    await api.get(statePath).set(serviceHeaders).expect(200, {
      revision: 1,
      state: original,
    })

    const submissions = ['Academia A', 'Academia B'].map(directoryState)
    const responses = await Promise.all(
      submissions.map((state) =>
        api.put(statePath).set(serviceHeaders).send({ revision: 1, state }),
      ),
    )
    expect(responses.map(({ status }) => status).sort()).toEqual([204, 409])
    const winner =
      submissions[responses.findIndex(({ status }) => status === 204)]
    await api.get(statePath).set(serviceHeaders).expect(200, {
      revision: 2,
      state: winner,
    })

    await api
      .put(statePath)
      .set(serviceHeaders)
      .send({ revision: 0, state: original })
      .expect(409)
    await api.get(statePath).set(serviceHeaders).expect(200, {
      revision: 2,
      state: winner,
    })
  })

  it('solo confirma un PATCH por revisión y no aplica un delta obsoleto', async () => {
    const api = request(app!.getHttpServer())
    const submissions = ['Academia A', 'Academia B'].map(
      (name) => directoryState(name).organizations,
    )
    const responses = await Promise.all(
      submissions.map((organizations) =>
        api
          .patch(statePath)
          .set(serviceHeaders)
          .send({ revision: 0, changes: { upserts: { organizations } } }),
      ),
    )
    expect(responses.map(({ status }) => status).sort()).toEqual([204, 409])
    const organizations =
      submissions[responses.findIndex(({ status }) => status === 204)]
    await api
      .patch(statePath)
      .set(serviceHeaders)
      .send({
        revision: 0,
        changes: { deletes: { organizations: [organizationId] } },
      })
      .expect(409)
    await api
      .get(statePath)
      .set(serviceHeaders)
      .expect(200, {
        revision: 1,
        state: { ...directoryState('Academia'), organizations },
      })
  })

  it('conserva el ganador entre un cambio de horario y una reserva simultánea', async () => {
    const api = request(app!.getHttpServer())
    const scheduled = {
      id: '497f515e-7359-423a-bacb-d06037b8c2c0',
      organizationId,
      courseId: planningCourse.id,
      date: '2026-12-13',
      startsAt: '09:00',
      endsAt: '10:00',
      room: 'Aula',
      version: 1,
    }
    await api.patch(statePath).set(serviceHeaders).send({ revision: 0, changes: { upserts: { sessions: [scheduled] } } }).expect(204)
    const candidates = [
      { ...scheduled, attendanceFrozen: true },
      { ...scheduled, startsAt: '11:00', endsAt: '12:00', version: 2 },
    ]
    const replies = await Promise.all(candidates.map((candidate) =>
      api.patch(statePath).set(serviceHeaders).send({ revision: 1, changes: { upserts: { sessions: [candidate] } } }),
    ))
    expect(replies.map((reply) => reply.status).sort()).toEqual([204, 409])
    const winner = candidates[replies.findIndex((reply) => reply.status === 204)]
    const read = await api.get(`${statePath}?format=2`).set(serviceHeaders).expect(200)
    expect(read.body.revision).toBe(2)
    expect(read.body.state.sessions).toEqual([winner])
  })

  it('revierte la baja y la revisión cuando falla el alta de una escritura compuesta', async () => {
    const api = request(app!.getHttpServer())
    const original = directoryState('Academia original')
    await api
      .put(statePath)
      .set(serviceHeaders)
      .send({ revision: 0, state: original })
      .expect(204)

    await database.query(`
      ALTER TABLE admin_directory_record
      ADD CONSTRAINT test_reject_directory_record CHECK (data->>'name' <> 'Fallo forzado')
    `)
    try {
      await api
        .patch(statePath)
        .set(serviceHeaders)
        .send({
          revision: 1,
          changes: {
            deletes: { organizations: [organizationId] },
            upserts: {
              planningCourses: [
                { ...planningCourse, name: 'Fallo forzado', version: 1 },
              ],
            },
          },
        })
        .expect(503)
      await api.get(statePath).set(serviceHeaders).expect(200, {
        revision: 1,
        state: original,
      })
    } finally {
      await database.query(
        'ALTER TABLE admin_directory_record DROP CONSTRAINT test_reject_directory_record',
      )
    }
  })

  it('mantiene el recibo y la versión de planificación al reemplazar por PUT v1', async () => {
    const api = request(app!.getHttpServer())
    const state = {
      ...directoryState('Academia'),
      planningCourses: [planningCourse],
    }
    const receipt = {
      organizationId,
      actorId: planningCourse.teacherId,
      key: '497f515e-7359-423a-bacb-d06037b8c2c0',
      fingerprint: 'huella-de-prueba',
      courseId: planningCourse.id,
    }
    await api
      .patch(statePath)
      .set(serviceHeaders)
      .send({
        revision: 0,
        changes: {
          upserts: {
            organizations: state.organizations,
            planningCourses: [{ ...planningCourse, version: 4 }],
            planningCourseReceipts: [receipt],
          },
        },
      })
      .expect(204)
    await api
      .get(statePath)
      .set(serviceHeaders)
      .expect(200, { revision: 1, state })
    await api
      .put(statePath)
      .set(serviceHeaders)
      .send({ revision: 1, state })
      .expect(204)
    const renamed = { ...planningCourse, name: 'Inglés B2' }
    await api
      .put(statePath)
      .set(serviceHeaders)
      .send({
        revision: 2,
        state: { ...state, planningCourses: [renamed] },
      })
      .expect(204)

    await api
      .get(`${statePath}?format=2`)
      .set(serviceHeaders)
      .expect(200, {
        revision: 3,
        state: {
          ...state,
          version: 2,
          planningCourses: [{ ...renamed, version: 5 }],
          planningCourseReceipts: [receipt],
        },
      })
  })

  it('proyecta sesiones v1 y avanza la versión solo para sesiones modificadas por PUT', async () => {
    const api = request(app!.getHttpServer())
    const session = {
      id: '497f515e-7359-423a-bacb-d06037b8c2c1',
      organizationId,
      courseId: planningCourse.id,
      date: '2026-04-05',
      startsAt: '09:00',
      endsAt: '10:00',
      room: 'Aula 1',
    }
    const legacy = {
      ...session,
      id: '497f515e-7359-423a-bacb-d06037b8c2c2',
      date: '2026-04-12',
    }
    const state = { ...directoryState('Academia'), sessions: [session, legacy] }
    await api
      .patch(statePath)
      .set(serviceHeaders)
      .send({
        revision: 0,
        changes: {
          upserts: {
            organizations: state.organizations,
            sessions: [{ ...session, version: 4 }, legacy],
          },
        },
      })
      .expect(204)
    await api
      .get(statePath)
      .set(serviceHeaders)
      .expect(200, { revision: 1, state })
    await api
      .put(statePath)
      .set(serviceHeaders)
      .send({ revision: 1, state })
      .expect(204)
    await api
      .get(`${statePath}?format=2`)
      .set(serviceHeaders)
      .expect(200)
      .expect(({ body }) =>
        expect(body.state.sessions).toEqual([
          { ...session, version: 4 },
          legacy,
        ]),
      )

    const moved = { ...session, room: 'Aula 2' }
    const legacyMoved = { ...legacy, room: 'Aula 3' }
    const updatedState = { ...state, sessions: [moved, legacyMoved] }
    await api
      .put(statePath)
      .set(serviceHeaders)
      .send({ revision: 2, state: updatedState })
      .expect(204)
    await api
      .put(statePath)
      .set(serviceHeaders)
      .send({ revision: 2, state })
      .expect(409)
    await api
      .get(statePath)
      .set(serviceHeaders)
      .expect(200, { revision: 3, state: updatedState })
    await api
      .get(`${statePath}?format=2`)
      .set(serviceHeaders)
      .expect(200)
      .expect(({ body }) =>
        expect(body.state.sessions).toEqual([
          { ...moved, version: 5 },
          { ...legacyMoved, version: 2 },
        ]),
      )
  })
})
