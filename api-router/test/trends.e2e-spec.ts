import {
  INestApplication,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import { createSdk, parseDateOnly } from 'atempo-sdk'
import type { GroqFetch, Sdk } from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { IdentityProvider } from '../src/auth/identity-provider'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import { configureApp } from '../src/configure-app'
import { configuredWebOrigin } from '../src/shared/cookies'

const auth = { Authorization: 'Bearer test-token' }

const config = { apiKey: 'clave-de-prueba', model: 'modelo-de-prueba' }

const trendsBody = {
  scope: 'class',
  records: [
    { student: 'alumno 1', date: '2026-10-05', status: 'late' },
    { student: 'alumno 2', date: '2026-09-14', status: 'present' },
    { student: 'alumno 1', date: '2026-11-02', status: 'absent' },
    { student: 'alumno 2', date: '2026-09-21', status: 'present' },
  ],
}

function groqAnswering(content: string): jest.Mock {
  return jest.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content } }] }),
  }))
}

describe('Trends HTTP (e2e)', () => {
  let app: INestApplication<App>
  let sdk: Sdk
  const verifyAccessToken = jest.fn(async (token: string) => {
    if (token === 'test-token')
      return { email: 'admin@atempo.test', emailVerified: true }
    if (token === 'unavailable-token')
      throw new ServiceUnavailableException({ code: 'IDENTITY_UNAVAILABLE' })
    throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
  })

  async function startAppWith(
    groqFetch: GroqFetch,
    readGroqConfig = () => config,
  ) {
    sdk = createSdk({ groqFetch, readGroqConfig })
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ATEMPO_SDK)
      .useValue(sdk)
      .overrideProvider(IdentityProvider)
      .useValue({ verifyAccessToken })
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  }

  afterEach(async () => {
    jest.clearAllMocks()
    await app.close()
  })

  it('POST /trends returns the period and the patterns', async () => {
    const groqFetch = groqAnswering(
      JSON.stringify({
        patterns: [
          { title: 'Faltas al final', explanation: 'alumno 1 falta.' },
        ],
      }),
    )
    await startAppWith(groqFetch)

    const response = await request(app.getHttpServer())
      .post('/trends')
      .set(auth)
      .send(trendsBody)
      .expect(200)

    expect(response.body).toEqual({
      period: { from: '2026-09-14', to: '2026-11-02' },
      patterns: [{ title: 'Faltas al final', explanation: 'alumno 1 falta.' }],
    })
    expect(verifyAccessToken).toHaveBeenCalledTimes(1)
    expect(verifyAccessToken).toHaveBeenCalledWith('test-token')
    expect(groqFetch).toHaveBeenCalledTimes(1)
  })

  it('POST /trends accepts the history of a class with 30 students and 100 sessions', async () => {
    const groqFetch = groqAnswering(JSON.stringify({ patterns: [] }))
    await startAppWith(groqFetch)
    const statuses = ['present', 'late', 'absent']
    const records = Array.from({ length: 30 * 100 }, (_, index) => {
      const day = new Date(Date.UTC(2026, 0, 1 + (index % 100)))
      return {
        student: `alumno ${(index % 30) + 1}`,
        date: day.toISOString().slice(0, 10),
        status: statuses[index % statuses.length],
      }
    })

    await request(app.getHttpServer())
      .post('/trends')
      .set(auth)
      .send({ scope: 'class', records })
      .expect(200)

    expect(groqFetch).toHaveBeenCalledTimes(1)
  })

  it('POST /trends without Bearer returns 401 and does not call Groq', async () => {
    const groqFetch = groqAnswering('{"patterns":[]}')
    await startAppWith(groqFetch)

    await request(app.getHttpServer())
      .post('/trends')
      .send(trendsBody)
      .expect(401)

    expect(groqFetch).not.toHaveBeenCalled()
  })

  it('rejects a token without a session before calling the SDK or Groq', async () => {
    const groqFetch = groqAnswering('{"patterns":[]}')
    await startAppWith(groqFetch)
    const detect = jest.spyOn(sdk, 'detectAttendanceTrends')

    const response = await request(app.getHttpServer())
      .post('/trends')
      .set('Authorization', 'Bearer invalid-token')
      .send(trendsBody)
      .expect(401)

    expect(response.body.code).toBe('INVALID_TOKEN')
    expect(response.body).not.toHaveProperty('patterns')
    for (const key of Object.keys(response.body))
      expect(['code', 'error', 'message', 'statusCode']).toContain(key)
    expect(verifyAccessToken).toHaveBeenCalledTimes(1)
    expect(detect).not.toHaveBeenCalled()
    expect(groqFetch).not.toHaveBeenCalled()
  })

  it('accepts a valid session cookie from the configured web origin', async () => {
    const groqFetch = groqAnswering('{"patterns":[]}')
    await startAppWith(groqFetch)

    await request(app.getHttpServer())
      .post('/trends')
      .set('Origin', configuredWebOrigin())
      .set('Cookie', 'atempo_access=test-token')
      .send(trendsBody)
      .expect(200)

    expect(verifyAccessToken).toHaveBeenCalledTimes(1)
    expect(verifyAccessToken).toHaveBeenCalledWith('test-token')
    expect(groqFetch).toHaveBeenCalledTimes(1)
  })

  it('rejects an invalid session cookie before calling the SDK or Groq', async () => {
    const groqFetch = groqAnswering('{"patterns":[]}')
    await startAppWith(groqFetch)
    const detect = jest.spyOn(sdk, 'detectAttendanceTrends')

    await request(app.getHttpServer())
      .post('/trends')
      .set('Origin', configuredWebOrigin())
      .set('Cookie', 'atempo_access=invalid-token')
      .send(trendsBody)
      .expect(401)

    expect(verifyAccessToken).toHaveBeenCalledWith('invalid-token')
    expect(detect).not.toHaveBeenCalled()
    expect(groqFetch).not.toHaveBeenCalled()
  })

  it('rejects a cookie from another origin before verifying it', async () => {
    const groqFetch = groqAnswering('{"patterns":[]}')
    await startAppWith(groqFetch)
    const detect = jest.spyOn(sdk, 'detectAttendanceTrends')

    const response = await request(app.getHttpServer())
      .post('/trends')
      .set('Origin', 'https://other.invalid')
      .set('Cookie', 'atempo_access=test-token')
      .send(trendsBody)
      .expect(403)

    expect(response.body.code).toBe('WEB_ORIGIN_NOT_ALLOWED')
    expect(verifyAccessToken).not.toHaveBeenCalled()
    expect(detect).not.toHaveBeenCalled()
    expect(groqFetch).not.toHaveBeenCalled()
  })

  it('uses the authorization header before a valid cookie', async () => {
    const groqFetch = groqAnswering('{"patterns":[]}')
    await startAppWith(groqFetch)
    const detect = jest.spyOn(sdk, 'detectAttendanceTrends')

    await request(app.getHttpServer())
      .post('/trends')
      .set('Origin', configuredWebOrigin())
      .set('Authorization', 'Bearer invalid-token')
      .set('Cookie', 'atempo_access=test-token')
      .send(trendsBody)
      .expect(401)

    expect(verifyAccessToken).toHaveBeenCalledWith('invalid-token')
    expect(detect).not.toHaveBeenCalled()
    expect(groqFetch).not.toHaveBeenCalled()
  })

  it('does not use a valid cookie when a malformed header is present', async () => {
    const groqFetch = groqAnswering('{"patterns":[]}')
    await startAppWith(groqFetch)
    const detect = jest.spyOn(sdk, 'detectAttendanceTrends')

    await request(app.getHttpServer())
      .post('/trends')
      .set('Origin', configuredWebOrigin())
      .set('Authorization', 'Basic invalid')
      .set('Cookie', 'atempo_access=test-token')
      .send(trendsBody)
      .expect(401)

    expect(verifyAccessToken).not.toHaveBeenCalled()
    expect(detect).not.toHaveBeenCalled()
    expect(groqFetch).not.toHaveBeenCalled()
  })

  it('returns identity unavailability before calling the SDK or Groq', async () => {
    const groqFetch = groqAnswering('{"patterns":[]}')
    await startAppWith(groqFetch)
    const detect = jest.spyOn(sdk, 'detectAttendanceTrends')

    const response = await request(app.getHttpServer())
      .post('/trends')
      .set('Authorization', 'Bearer unavailable-token')
      .send(trendsBody)
      .expect(503)

    expect(response.body.code).toBe('IDENTITY_UNAVAILABLE')
    expect(detect).not.toHaveBeenCalled()
    expect(groqFetch).not.toHaveBeenCalled()
  })

  it.each([
    '2026-09-14',
    '2024-02-29',
    '2027-02-29',
    '2026-04-31',
    ' 2026-09-14 ',
    '0000-01-01',
    '0000-02-29',
    '0099-12-31',
    '10000-01-01',
    '2026-1-01',
  ])('matches the SDK date contract for %s', async (date) => {
    const groqFetch = groqAnswering('{"patterns":[]}')
    await startAppWith(groqFetch)
    const detect = jest.spyOn(sdk, 'detectAttendanceTrends')
    const acceptedBySdk = parseDateOnly(date).ok

    await request(app.getHttpServer())
      .post('/trends')
      .set(auth)
      .send({
        scope: 'class',
        records: [{ student: 'alumno 1', date, status: 'late' }],
      })
      .expect(acceptedBySdk ? 200 : 400)

    expect(detect).toHaveBeenCalledTimes(acceptedBySdk ? 1 : 0)
    expect(groqFetch).toHaveBeenCalledTimes(acceptedBySdk ? 1 : 0)
  })

  it.each([
    ['without scope', { records: trendsBody.records }],
    ['with an unknown scope', { ...trendsBody, scope: 'school' }],
    ['without records', { scope: 'class' }],
    ['with empty records', { scope: 'class', records: [] }],
    [
      'with a bad date',
      {
        scope: 'class',
        records: [{ student: 'alumno 1', date: 'ayer', status: 'late' }],
      },
    ],
    [
      'with a date that does not exist (2026-13-45)',
      {
        scope: 'class',
        records: [{ student: 'alumno 1', date: '2026-13-45', status: 'late' }],
      },
    ],
    [
      'with a date that does not exist (2027-02-29)',
      {
        scope: 'class',
        records: [{ student: 'alumno 1', date: '2027-02-29', status: 'late' }],
      },
    ],
    [
      'with a record without status',
      {
        scope: 'class',
        records: [{ student: 'alumno 1', date: '2026-10-05' }],
      },
    ],
  ])('POST /trends %s returns 400 and does not call Groq', async (_, body) => {
    const groqFetch = groqAnswering('{"patterns":[]}')
    await startAppWith(groqFetch)

    await request(app.getHttpServer())
      .post('/trends')
      .set(auth)
      .send(body)
      .expect(400)

    expect(groqFetch).not.toHaveBeenCalled()
  })

  it('POST /trends returns 502 AI_UNAVAILABLE without the Groq key', async () => {
    const groqFetch = groqAnswering('{"patterns":[]}')
    await startAppWith(groqFetch, () => ({
      apiKey: undefined as unknown as string,
      model: config.model,
    }))

    const response = await request(app.getHttpServer())
      .post('/trends')
      .set(auth)
      .send(trendsBody)
      .expect(502)

    expect(response.body.code).toBe('AI_UNAVAILABLE')
    expect(groqFetch).not.toHaveBeenCalled()
  })

  it('POST /trends returns 502 when Groq is down', async () => {
    const groqFetch: GroqFetch = async () => {
      throw new Error('network down')
    }
    await startAppWith(groqFetch)

    const response = await request(app.getHttpServer())
      .post('/trends')
      .set(auth)
      .send(trendsBody)
      .expect(502)

    expect(response.body.code).toBe('AI_UNAVAILABLE')
  })

  it('POST /trends returns 502 when Groq answers with an error status', async () => {
    const groqFetch: GroqFetch = async () => ({
      ok: false,
      status: 500,
      json: async () => ({}),
    })
    await startAppWith(groqFetch)

    await request(app.getHttpServer())
      .post('/trends')
      .set(auth)
      .send(trendsBody)
      .expect(502)
  })

  it('POST /trends returns 502 when the AI answer is unreadable', async () => {
    await startAppWith(groqAnswering('esto no es JSON'))

    const response = await request(app.getHttpServer())
      .post('/trends')
      .set(auth)
      .send(trendsBody)
      .expect(502)

    expect(response.body.code).toBe('AI_UNAVAILABLE')
  })
})
