import { INestApplication, UnauthorizedException } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import { createSdk } from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { configureApp } from '../src/configure-app'
import { MockApiModule } from '../src/mock-api/mock-api.module'
import { AuthService } from '../src/auth/auth.service'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import { createTestTeacherSessionRepository } from './support/teacher-session-repository'
import {
  codeForPeriod,
  codePeriodOf,
  sampleDay,
} from '../src/mock-api/sample-data'

// Respuestas de error del mock que mock-api.e2e-spec.ts no alcanza.
describe('Mock API v1 errors (e2e)', () => {
  let app: INestApplication<App>
  const today = sampleDay()
  const sessionId = `session-${today}`
  const studentId = 'student-victor-chang'
  const auth = { Authorization: 'Bearer teacher-token' }
  const ada = { Authorization: 'Bearer ada-token' }

  beforeEach(async () => {
    const emailsByToken: Record<string, string> = {
      'Bearer teacher-token': 'profesor@atempo.test',
      'Bearer test-token': 'victor-chang@atempo.test',
      'Bearer ada-token': 'ada.lopez@clase.test',
    }
    const getEmail = async (authorization?: string) => {
      const email = emailsByToken[authorization ?? '']
      if (email === undefined) {
        throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
      }
      return email
    }
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [MockApiModule],
    })
      .overrideProvider(ATEMPO_SDK)
      .useValue(
        createSdk({
          teacherSessionRepository: createTestTeacherSessionRepository(),
        }),
      )
      .overrideProvider(AuthService)
      .useValue({
        requireEmailOwnership: async (authorization?: string) => {
          const email = emailsByToken[authorization ?? '']
          if (email === undefined)
            throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
          return email
        },
        getCheckInEmail: async (authorization?: string) => {
          const email = emailsByToken[authorization ?? '']
          if (email === undefined) {
            throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
          }
          return email
        },
        getCheckInStudentEmail: getEmail,
        getDirectoryEmail: getEmail,
      })
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await app.close()
  })

  it('answers 409 SESSION_NOT_OPEN when closing a session that is not open', async () => {
    const response = await request(app.getHttpServer())
      .post(`/sessions/${sessionId}/close`)
      .set(auth)
      .expect(409)
    expect(response.body.code).toBe('SESSION_NOT_OPEN')
  })

  it('answers 409 SESSION_NOT_OPEN when asking for a code without an open session', async () => {
    const response = await request(app.getHttpServer())
      .get(`/sessions/${sessionId}/check-in-code`)
      .set(auth)
      .expect(409)
    expect(response.body.code).toBe('SESSION_NOT_OPEN')
  })

  it('answers 409 SESSION_NOT_TODAY when opening a session of another day', async () => {
    const otherDay = '2026-11-29'
    const otherSessionId = `session-${otherDay}`
    // Con la hora mockeada en el día anterior, la lista crea la sesión de ese día.
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-29T08:00:00Z'))
    await request(app.getHttpServer())
      .get(`/sessions?date=${otherDay}`)
      .set(auth)
      .expect(200)

    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-30T08:00:00Z'))
    const response = await request(app.getHttpServer())
      .post(`/sessions/${otherSessionId}/open`)
      .set(auth)
      .expect(409)
    expect(response.body.code).toBe('SESSION_NOT_TODAY')
  })

  it('answers 404 SESSION_NOT_FOUND when correcting an unknown session', async () => {
    const response = await request(app.getHttpServer())
      .put(`/sessions/session-unknown/attendances/${studentId}`)
      .set(auth)
      .send({ status: 'present' })
      .expect(404)
    expect(response.body.code).toBe('SESSION_NOT_FOUND')
  })

  it('answers 404 STUDENT_NOT_ENROLLED when correcting an unknown student', async () => {
    const response = await request(app.getHttpServer())
      .put(`/sessions/${sessionId}/attendances/student-unknown`)
      .set(auth)
      .send({ status: 'present' })
      .expect(404)
    expect(response.body.code).toBe('STUDENT_NOT_ENROLLED')
  })

  it('answers 400 VALIDATION_FAILED for an absent student with a check-in time, before looking up the session', async () => {
    const response = await request(app.getHttpServer())
      .put(`/sessions/session-unknown/attendances/${studentId}`)
      .set(auth)
      .send({ status: 'absent', checkedInAt: `${today}T09:20:00+01:00` })
      .expect(400)
    expect(response.body).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      code: 'VALIDATION_FAILED',
      message: 'La petición no es válida.',
      details: [
        {
          field: 'checkedInAt',
          message: 'Un alumno ausente no tiene hora de entrada.',
        },
      ],
    })
  })

  it('answers 400 VALIDATION_FAILED for an absent student with a null check-in time', async () => {
    const response = await request(app.getHttpServer())
      .put(`/sessions/${sessionId}/attendances/${studentId}`)
      .set(auth)
      .send({ status: 'absent', checkedInAt: null })
      .expect(400)
    expect(response.body.code).toBe('VALIDATION_FAILED')
    expect(response.body.details).toEqual([
      {
        field: 'checkedInAt',
        message: 'Un alumno ausente no tiene hora de entrada.',
      },
    ])
  })

  // Contrato anterior a la SDK: un checkedInAt null en present o late deja la hora en null.
  it('clears the check-in time when a present correction sends checkedInAt null', async () => {
    const server = app.getHttpServer()
    await request(server)
      .post(`/sessions/${sessionId}/open`)
      .set(auth)
      .expect(200)
    await request(server)
      .put(`/sessions/${sessionId}/attendances/${studentId}`)
      .set(auth)
      .send({ status: 'present', checkedInAt: `${today}T09:02:00+01:00` })
      .expect(200)

    const response = await request(server)
      .put(`/sessions/${sessionId}/attendances/${studentId}`)
      .set(auth)
      .send({ status: 'present', checkedInAt: null })
      .expect(200)
    expect(response.body).toMatchObject({
      status: 'present',
      checkedInAt: null,
    })
  })

  it('marks present exactly at the start plus lateMinutes, and late one millisecond after', async () => {
    const session = 'session-2026-11-30'
    const limit = Date.parse('2026-11-30T08:10:00Z')
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-30T08:00:00Z'))
    await request(app.getHttpServer())
      .post(`/sessions/${session}/open`)
      .set(auth)
      .expect(200)

    jest.spyOn(Date, 'now').mockReturnValue(limit)
    const atLimit = await request(app.getHttpServer())
      .post('/check-ins')
      .set(ada)
      .send({ code: codeForPeriod(codePeriodOf(limit)) })
      .expect(201)
    expect(atLimit.body.status).toBe('present')
  })

  it('marks late one millisecond after the limit', async () => {
    const session = 'session-2026-11-30'
    const afterLimit = Date.parse('2026-11-30T08:10:00.001Z')
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-30T08:00:00Z'))
    await request(app.getHttpServer())
      .post(`/sessions/${session}/open`)
      .set(auth)
      .expect(200)

    jest.spyOn(Date, 'now').mockReturnValue(afterLimit)
    const response = await request(app.getHttpServer())
      .post('/check-ins')
      .set(ada)
      .send({ code: codeForPeriod(codePeriodOf(afterLimit)) })
      .expect(201)
    expect(response.body.status).toBe('late')
  })
})
