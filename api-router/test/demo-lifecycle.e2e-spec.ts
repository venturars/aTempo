import { INestApplication, UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { createSdk } from 'atempo-sdk'
import request from 'supertest'
import type { App } from 'supertest/types'
import { AuthService } from '../src/auth/auth.service'
import { configureApp } from '../src/configure-app'
import { MockApiModule } from '../src/mock-api/mock-api.module'
import { sampleDay } from '../src/mock-api/sample-data'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'

describe('Demo storage lifecycle', () => {
  const apps: INestApplication<App>[] = []
  const teacher = { Authorization: 'Bearer teacher' }
  const student = { Authorization: 'Bearer student' }

  async function startRouter() {
    const fixture = await Test.createTestingModule({ imports: [MockApiModule] })
      .overrideProvider(ATEMPO_SDK)
      .useValue(createSdk({}))
      .overrideProvider(AuthService)
      .useValue({
        requireEmailOwnership: async (authorization?: string) => {
          if (authorization === 'Bearer teacher') return 'profesor@atempo.test'
          if (authorization === 'Bearer student') return 'ada.lopez@clase.test'
          throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
        },
        getDirectoryEmail: async (authorization?: string) => {
          if (authorization === 'Bearer teacher') return 'profesor@atempo.test'
          if (authorization === 'Bearer student') return 'ada.lopez@clase.test'
          throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
        },
      })
      .compile()
    const app = fixture.createNestApplication<INestApplication<App>>()
    configureApp(app)
    await app.init()
    apps.push(app)
    return app
  }

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()))
    jest.restoreAllMocks()
  })

  it('does not share sessions or notices between instances or retain them after restart', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-30T08:05:00Z'))
    const sessionId = `session-${sampleDay()}`
    const first = await startRouter()
    const second = await startRouter()
    const firstHttp = request(first.getHttpServer())
    await firstHttp.post(`/sessions/${sessionId}/open`).set(teacher).expect(200)
    await firstHttp
      .post('/students/me/notices')
      .set(student)
      .send({
        id: '5b1f0c2e-8d4a-4f6b-9a3e-2c7d1e0f4a11',
        kind: 'absence',
        date: '2026-12-01',
        reason: 'Notice in first instance',
      })
      .expect(201)
    const firstNotices = await firstHttp
      .get('/courses/course-ai-engineering/notices')
      .set(teacher)
      .expect(200)
    expect(firstNotices.body).toHaveLength(1)

    const verifyEmpty = async (app: INestApplication<App>) => {
      const http = request(app.getHttpServer())
      const session = await http
        .get(`/sessions/${sessionId}`)
        .set(teacher)
        .expect(200)
      expect(session.body.state).toBe('scheduled')
      const notices = await http
        .get('/courses/course-ai-engineering/notices')
        .set(teacher)
        .expect(200)
      expect(notices.body).toEqual([])
    }
    await verifyEmpty(second)
    await first.close()
    apps.splice(apps.indexOf(first), 1)
    const restarted = await startRouter()
    await verifyEmpty(restarted)
  })
})
