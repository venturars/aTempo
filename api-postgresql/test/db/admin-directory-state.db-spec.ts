import { INestApplication } from '@nestjs/common'
import { Pool } from 'pg'
import request from 'supertest'
import { App } from 'supertest/types'
import { startApp } from './test-app'
import { useTestDatabase } from './test-database'

const statePath = '/internal/admin-directory-state'
const serviceToken = 'admin-directory-db-test'
const serviceHeaders = { Authorization: `Bearer ${serviceToken}` }

function directoryState(name: string) {
  return {
    version: 1,
    organizations: [
      { id: '497f515e-7359-423a-bacb-d06037b8c2bd', name, taxId: 'B87654321' },
    ],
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

  beforeAll(() => {
    database = useTestDatabase()
    originalToken = process.env.ATEMPO_ADMIN_STATE_TOKEN
    process.env.ATEMPO_ADMIN_STATE_TOKEN = serviceToken
  })

  beforeEach(async () => {
    await database.query('TRUNCATE admin_directory_state')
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
      await database.query('TRUNCATE admin_directory_state')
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
})
