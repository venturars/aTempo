import { INestApplication, UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { createPostgresAdminDirectoryStore, createSdk } from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { IdentityProvider } from '../src/auth/identity-provider'
import { configureApp } from '../src/configure-app'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'

// La API debe usar una base desechable sembrada con admin-directory-v1-large.sql
// antes de aplicar la migración 04.
const postgresApi = process.env.TEST_MIGRATED_DIRECTORY_API_URL
const serviceToken = 'migrated-directory-test'
const adminEmail = 'new-admin@atempo.test'
const orgId = '20000000-0000-4000-8000-000000000001'
const courseId = '20000000-0000-4000-8000-000000000004'
const historicalOrgId = '10000000-0000-4000-8000-000000000001'
const sessionsPath = `/organizations/${orgId}/courses/${courseId}/sessions`
const selectedSuite = postgresApi ? describe : describe.skip
const internalPath = `${postgresApi}/internal/admin-directory-state`
const credentials = {
  Cookie: `atempo_access=${adminEmail}`,
  Origin: 'http://localhost:5191',
}

selectedSuite('Directorio v1 migrado con más de 10 MiB', () => {
  it('confirma sesiones individuales, un lote de 366 y dos altas en carrera sin enviar el historial', async () => {
    const writes: string[] = []
    const writeStatuses: number[] = []
    let beforeWrite: (() => Promise<void>) | undefined
    const persistenceFetch: typeof fetch = async (input, init) => {
      if (init?.method !== 'PATCH') return fetch(input, init)
      expect(input).toBe(internalPath)
      writes.push(String(init.body))
      await beforeWrite?.()
      const response = await fetch(input, init)
      writeStatuses.push(response.status)
      return response
    }

    async function startRouter() {
      const readApiUrl = () => postgresApi
      const adminState = createPostgresAdminDirectoryStore({
        readApiUrl,
        readToken: () => serviceToken,
        fetch: persistenceFetch,
      })
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(ATEMPO_SDK)
        .useValue(
          createSdk({
            adminState,
            readPostgresApiUrl: readApiUrl,
            fetch: persistenceFetch,
          }),
        )
        .overrideProvider(IdentityProvider)
        .useValue({
          verifyAccessToken(token: string) {
            if (token !== adminEmail) throw new UnauthorizedException()
            return { email: adminEmail, emailVerified: true }
          },
        })
        .compile()
      const app = module.createNestApplication<INestApplication<App>>()
      configureApp(app)
      await app.init()
      return app
    }

    const headers = { Authorization: `Bearer ${serviceToken}` }
    const legacy = await fetch(internalPath, { headers })
    expect(legacy.status).toBe(200)
    const legacyJson = await legacy.text()
    expect(Buffer.byteLength(legacyJson, 'utf8')).toBeGreaterThan(
      10 * 1024 * 1024,
    )
    expect(JSON.parse(legacyJson)).toMatchObject({
      revision: 41,
      state: { version: 1 },
    })

    const schedule = {
      starts_at: '09:00',
      ends_at: '10:00',
      room: 'Aula nueva',
    }
    const dates = Array.from({ length: 366 }, (_, index) =>
      new Date(Date.UTC(2028, 0, index + 1)).toISOString().slice(0, 10),
    )
    const router = await startRouter()
    try {
      const api = request(router.getHttpServer())
      await api
        .post(sessionsPath)
        .set(credentials)
        .send({
          ...schedule,
          date: '2027-01-01',
        })
        .expect(201)
      await api
        .post(`${sessionsPath}/batch`)
        .set(credentials)
        .send({
          ...schedule,
          dates,
        })
        .expect(201)
        .expect(({ body }) => {
          expect(body).toMatchObject({ candidate_count: 366, skipped_count: 0 })
          expect(body.sessions).toHaveLength(366)
          expect(
            body.sessions.map(({ version }: { version: number }) => version),
          ).toEqual(Array(366).fill(1))
        })
    } finally {
      await router.close()
    }

    expect(writes).toHaveLength(2)
    expect(JSON.parse(writes[0]!)).toEqual({
      revision: 41,
      changes: {
        upserts: {
          sessions: [
            {
              id: expect.any(String),
              organizationId: orgId,
              courseId,
              date: '2027-01-01',
              startsAt: '09:00',
              endsAt: '10:00',
              room: schedule.room,
              version: 1,
            },
          ],
        },
      },
    })
    expect(JSON.parse(writes[1]!)).toEqual({
      revision: 42,
      changes: {
        sessionBatch: {
          organizationId: orgId,
          courseId,
          startsAt: '09:00',
          endsAt: '10:00',
          room: schedule.room,
          version: 1,
          sessions: dates.map((date) => ({ id: expect.any(String), date })),
        },
      },
    })
    expect(writes[0]).not.toContain(historicalOrgId)
    expect(writes[1]).not.toContain(historicalOrgId)
    expect(Buffer.byteLength(writes[0]!, 'utf8')).toBeLessThan(1024)
    expect(Buffer.byteLength(writes[1]!, 'utf8')).toBeLessThan(32 * 1024)

    const restartedRouter = await startRouter()
    const secondRouter = await startRouter()
    try {
      const first = request(restartedRouter.getHttpServer())
      const second = request(secondRouter.getHttpServer())
      await first
        .get(sessionsPath)
        .set(credentials)
        .expect(200)
        .expect(({ body }) => {
          expect(body).toHaveLength(367)
          expect(
            body.map(({ version }: { version: number }) => version),
          ).toEqual(Array(367).fill(1))
        })

      // Ambos routers leen la revisión 43 antes de enviar el PATCH a PostgreSQL.
      let release!: () => void
      const bothWrites = new Promise<void>((resolve) => {
        release = resolve
      })
      const deadline = setTimeout(release, 4000)
      let waiting = 0
      beforeWrite = () => {
        waiting++
        if (waiting === 2) release()
        return bothWrites
      }
      const raceDates = ['2027-01-02', '2027-01-03']
      try {
        await Promise.all(
          [first, second].map((api, index) =>
            api
              .post(sessionsPath)
              .set(credentials)
              .send({
                ...schedule,
                date: raceDates[index],
              })
              .expect(201),
          ),
        )
      } finally {
        clearTimeout(deadline)
        beforeWrite = undefined
      }
      expect(writeStatuses.slice(2).sort()).toEqual([204, 204, 409])
      expect(writes.slice(2).map((body) => JSON.parse(body).revision)).toEqual([
        43, 43, 44,
      ])
      for (const body of writes.slice(2)) {
        expect(body).not.toContain(historicalOrgId)
        expect(JSON.parse(body).changes).toEqual({
          upserts: {
            sessions: [
              expect.objectContaining({
                organizationId: orgId,
                courseId,
                date: expect.stringMatching(/^2027-01-0[23]$/),
              }),
            ],
          },
        })
      }
      await first
        .get(sessionsPath)
        .set(credentials)
        .expect(200)
        .expect(({ body }) => {
          expect(body).toHaveLength(369)
          expect(body).toEqual(
            expect.arrayContaining(
              raceDates.map((date) => expect.objectContaining({ date })),
            ),
          )
        })
    } finally {
      await Promise.all([restartedRouter.close(), secondRouter.close()])
    }
    const extended = await fetch(`${internalPath}?format=2`, { headers })
    expect(extended.status).toBe(200)
    expect(await extended.json()).toMatchObject({
      revision: 45,
      state: {
        version: 2,
        enrollments: [
          {
            courseId: '10000000-0000-4000-8000-000000000006',
            personId: '10000000-0000-4000-8000-000000000005',
          },
        ],
        planningCourses: [
          expect.objectContaining({
            id: '10000000-0000-4000-8000-000000000004',
            organizationId: historicalOrgId,
            studentIds: ['10000000-0000-4000-8000-000000000005'],
            version: 1,
          }),
          expect.objectContaining({
            id: courseId,
            organizationId: orgId,
            version: 1,
          }),
        ],
      },
    })
  }, 30_000)
})
