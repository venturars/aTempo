import { INestApplication } from '@nestjs/common'
import { Pool } from 'pg'
import request from 'supertest'
import { App } from 'supertest/types'
import { startApp } from './test-app'
import { useTestDatabase } from './test-database'
import { createSdk } from '../../../sdk/src/composition/create-sdk'
import { createPostgresAdminDirectoryStore } from '../../../sdk/src/infrastructure/postgres-admin-directory-store'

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

const historicalGuest = {
  id: '497f515e-7359-423a-bacb-d06037b8c2c1',
  organizationId,
  identificationDocument: '11223344C',
  email: 'historica@atempo.test',
  firstName: 'Ada',
  lastName: 'López',
  birthDate: null,
  phone: null,
  invitationStatus: 'pending',
  roles: ['student'],
}
const invitedGuest = {
  ...historicalGuest,
  id: '497f515e-7359-423a-bacb-d06037b8c2c2',
  identificationDocument: '87654321B',
  email: 'invitada@atempo.test',
  roles: ['teacher'],
  invitation: {
    tokenDigest: 'a1'.repeat(32),
    email: 'invitada@atempo.test',
    role: 'teacher',
    expiresAt: '2026-12-18T17:00:00.000Z',
    consumedAt: null,
  },
}
const reservation = {
  attemptId: '4c349cfd-5135-46e7-9e54-864bb23b1d02',
  status: 'sending',
  reservedUntil: '2026-12-16T17:01:00.000Z',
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

  it('conserva los enlaces emitidos y el canje tras reiniciar la API y la SDK', async () => {
    const adminEmail = 'admin@atempo.test'
    const administrator = {
      ...historicalGuest,
      email: adminEmail,
      invitationStatus: 'active',
      roles: ['organization_admin'],
    }
    await request(app!.getHttpServer())
      .put(statePath)
      .set(serviceHeaders)
      .send({
        revision: 0,
        state: { ...directoryState('Academia'), people: [administrator] },
      })
      .expect(204)

    await app!.listen(0, '127.0.0.1')
    let url = await app!.getUrl()
    const sdk = () =>
      createSdk({
        adminState: createPostgresAdminDirectoryStore({
          readApiUrl: () => url,
          readToken: () => serviceToken,
        }),
      })
    const guest = {
      organizationId,
      actorEmail: adminEmail,
      email: 'alumna@atempo.test',
      firstName: 'Ada',
      lastName: 'López',
      identificationDocument: '87654321B',
      role: 'student' as const,
    }
    const first = await sdk().issuePersonInvitation(guest)
    const second = await sdk().issuePersonInvitation({
      ...guest,
      email: 'profesora@atempo.test',
      identificationDocument: '12345678A',
      role: 'teacher',
    })
    if (!first.ok || !second.ok)
      throw new Error('No se emitieron las invitaciones')
    expect(first.value.token).not.toBe(second.value.token)
    expect(
      (
        await sdk().redeemPersonInvitation({
          token: first.value.token,
          actorEmail: guest.email,
        })
      ).ok,
    ).toBe(true)

    await app!.close()
    app = await startApp()
    await app.listen(0, '127.0.0.1')
    url = await app.getUrl()
    const restarted = sdk()
    const people = await restarted.listPeople({ organizationId })
    if (!people.ok) throw new Error('No se pudo leer el directorio')
    expect(people.value).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: first.value.person.id,
          invitationStatus: 'active',
        }),
        expect.objectContaining({
          id: second.value.person.id,
          invitationStatus: 'pending',
        }),
      ]),
    )
    expect(
      await restarted.redeemPersonInvitation({
        token: first.value.token,
        actorEmail: guest.email,
      }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } })
    expect(
      (
        await restarted.redeemPersonInvitation({
          token: second.value.token,
          actorEmail: 'profesora@atempo.test',
        })
      ).ok,
    ).toBe(true)
  })

  it('conserva una ficha histórica y activa la invitada una vez tras reiniciar la API', async () => {
    const initial = { ...directoryState('Academia'), people: [historicalGuest] }
    await request(app!.getHttpServer())
      .put(statePath)
      .set(serviceHeaders)
      .send({ revision: 0, state: initial })
      .expect(204)
    await request(app!.getHttpServer())
      .patch(statePath)
      .set(serviceHeaders)
      .send({ revision: 1, changes: { upserts: { people: [invitedGuest] } } })
      .expect(204)

    await app!.close()
    app = undefined
    app = await startApp()
    const api = request(app.getHttpServer())
    const before = {
      ...initial,
      version: 2,
      people: [historicalGuest, invitedGuest],
      planningCourseReceipts: [],
    }
    const versionedPath = statePath + '?format=2'
    await api.get(versionedPath).set(serviceHeaders).expect(200, {
      revision: 2,
      state: before,
    })

    const activations = [
      '2026-12-17T10:00:00.000Z',
      '2026-12-17T10:00:01.000Z',
    ].map((consumedAt) => ({
      ...invitedGuest,
      invitationStatus: 'active',
      invitation: { ...invitedGuest.invitation, consumedAt },
    }))
    const responses = await Promise.all(
      activations.map((person) =>
        api
          .patch(statePath)
          .set(serviceHeaders)
          .send({
            revision: 2,
            changes: { upserts: { people: [person] } },
          }),
      ),
    )
    expect(responses.map(({ status }) => status).sort()).toEqual([204, 409])
    const winner =
      activations[responses.findIndex(({ status }) => status === 204)]
    await api
      .get(versionedPath)
      .set(serviceHeaders)
      .expect(200, {
        revision: 3,
        state: { ...before, people: [historicalGuest, winner] },
      })
  })

  it('rechaza metadatos de invitación incoherentes sin avanzar la revisión', async () => {
    const api = request(app!.getHttpServer())
    const invalidMetadata = [
      { tokenDigest: 'a'.repeat(63) },
      { email: 'otra@atempo.test' },
      { role: 'student' },
      { expiresAt: 'no-es-una-fecha' },
      { consumedAt: '2026-12-17T10:00:00.000Z' },
      { token: 'valor-de-prueba' },
      { delivery: { ...reservation, attemptId: 'incorrecto' } },
      { delivery: { ...reservation, status: 'unsent' } },
      { delivery: { ...reservation, status: 'sent' } },
      { delivery: { ...reservation, reservedUntil: null } },
      {
        delivery: {
          ...reservation,
          reservedUntil: invitedGuest.invitation.expiresAt,
        },
      },
      { delivery: { ...reservation, token: 'valor-de-prueba' } },
    ]
    for (const changes of invalidMetadata) {
      await api
        .patch(statePath)
        .set(serviceHeaders)
        .send({
          revision: 0,
          changes: {
            upserts: {
              people: [
                {
                  ...invitedGuest,
                  invitation: { ...invitedGuest.invitation, ...changes },
                },
              ],
            },
          },
        })
        .expect(400)
    }
    await api
      .get(statePath)
      .set(serviceHeaders)
      .expect(200, { revision: 0, state: null })
  })

  it('recupera una reserva y su resultado tras reiniciar la API sin aplicar revisiones obsoletas', async () => {
    const initial = { ...directoryState('Academia'), people: [historicalGuest] }
    const pending = {
      ...invitedGuest,
      invitation: { ...invitedGuest.invitation, delivery: reservation },
    }
    const original = request(app!.getHttpServer())
    await original
      .put(statePath)
      .set(serviceHeaders)
      .send({ revision: 0, state: initial })
      .expect(204)
    await original
      .patch(statePath)
      .set(serviceHeaders)
      .send({ revision: 1, changes: { upserts: { people: [pending] } } })
      .expect(204)
    await app!.close()
    app = undefined
    app = await startApp()

    const restarted = request(app.getHttpServer())
    const versionedPath = statePath + '?format=2'
    const state = { ...initial, version: 2, planningCourseReceipts: [] }
    await restarted
      .get(versionedPath)
      .set(serviceHeaders)
      .expect(200, {
        revision: 2,
        state: { ...state, people: [historicalGuest, pending] },
      })
    const results = ['failed', 'sent'].map((status) => ({
      ...pending,
      invitation: {
        ...invitedGuest.invitation,
        delivery: { attemptId: reservation.attemptId, status },
      },
    }))
    const responses = await Promise.all(
      results.map((person) =>
        restarted
          .patch(statePath)
          .set(serviceHeaders)
          .send({ revision: 2, changes: { upserts: { people: [person] } } }),
      ),
    )
    expect(responses.map(({ status }) => status).sort()).toEqual([204, 409])
    const winner = results[responses.findIndex(({ status }) => status === 204)]
    await app.close()
    app = undefined
    app = await startApp()
    await request(app.getHttpServer())
      .get(versionedPath)
      .set(serviceHeaders)
      .expect(200, {
        revision: 3,
        state: { ...state, people: [historicalGuest, winner] },
      })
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
