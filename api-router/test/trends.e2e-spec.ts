import { INestApplication } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import { createSdk } from 'atempo-sdk'
import type { GroqFetch } from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import { configureApp } from '../src/configure-app'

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

  async function startAppWith(
    groqFetch: GroqFetch,
    readGroqConfig = () => config,
  ) {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ATEMPO_SDK)
      .useValue(createSdk({ groqFetch, readGroqConfig }))
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  }

  afterEach(async () => {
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
