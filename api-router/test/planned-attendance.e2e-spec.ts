import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
  type AdminDirectoryState,
  AppError,
  createPostgresAdminDirectoryStore,
  createSdk,
  err,
} from 'atempo-sdk'
import request from 'supertest'
import type { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import {
  auth0AccessToken,
  auth0Config,
  auth0JwksResponse,
  auth0JwksUrl,
} from './support/auth0-token'
import { createTestTeacherSessionRepository } from './support/teacher-session-repository'

const origin = 'http://localhost:5191'
const today = '2026-12-13'
const start = Date.parse('2026-12-12T23:00:00Z')
const key = 'planned-attendance-test'
const directoryUrl = 'http://directory.test'
const codeKey = 'collision-fixture'
const organization = { id: randomUUID(), name: 'Academia', taxId: 'B87654321' }
const outside = { id: randomUUID(), name: 'Otra academia', taxId: 'B12345678' }

function person(
  firstName: string,
  organizationId: string,
  role: 'teacher' | 'student',
): AdminDirectoryState['people'][number] {
  return {
    id: randomUUID(),
    organizationId,
    identificationDocument: firstName,
    email: firstName.toLowerCase() + '@attendance-fixture.test',
    firstName,
    lastName: 'Prueba',
    birthDate: null,
    phone: null,
    invitationStatus: 'active',
    roles: [role],
  }
}

const teacher = person('Docente', organization.id, 'teacher')
const otherTeacher = person('Docente2', organization.id, 'teacher')
const emptyTeacher = person('SinCursos', organization.id, 'teacher')
const student = person('Alumna', organization.id, 'student')
const otherStudent = person('Control', organization.id, 'student')
const outsideStudent = person('Externa', outside.id, 'student')
const people = [
  teacher,
  otherTeacher,
  emptyTeacher,
  student,
  otherStudent,
  outsideStudent,
]
const course = {
  id: randomUUID(),
  organizationId: organization.id,
  name: 'Álgebra',
  teacherId: teacher.id,
  studentIds: [student.id],
  version: 1,
}
const otherCourse = {
  ...course,
  id: randomUUID(),
  name: 'Historia',
  teacherId: otherTeacher.id,
  studentIds: [otherStudent.id],
}
// These UUIDs produce the same short code at the configured test instant.
const session = {
  id: '48348348-aaaa-4aaa-8aaa-000000000448',
  organizationId: organization.id,
  courseId: course.id,
  date: today,
  startsAt: '00:00',
  endsAt: '01:00',
  room: 'Aula 1',
  version: 1,
}
const otherSession = {
  ...session,
  id: '48348348-aaaa-4aaa-8aaa-00000000063c',
  courseId: otherCourse.id,
}
const future = {
  ...session,
  id: randomUUID(),
  startsAt: '08:00',
  date: '2026-12-14',
}

function identity(actor: (typeof people)[number]) {
  const token = auth0AccessToken(key, {
    sub: 'auth0|' + actor.id,
    email: actor.email,
    email_verified: true,
  })
  return {
    bearer: { Authorization: 'Bearer ' + token },
    web: { Origin: origin, Cookie: 'atempo_access=' + token },
  }
}

describe('Planned attendance (HTTP)', () => {
  let app: INestApplication<App>
  let state: AdminDirectoryState
  let directoryAvailable: boolean
  let directoryRevision: number
  let directory: ReturnType<typeof createPostgresAdminDirectoryStore>
  let repository: ReturnType<typeof createTestTeacherSessionRepository>
  let originalEnvironment: NodeJS.ProcessEnv

  beforeEach(async () => {
    originalEnvironment = { ...process.env }
    Object.assign(process.env, auth0Config, {
      ATEMPO_WEB_ORIGIN: origin,
      API_MOCK: 'false',
      ATEMPO_ATTENDANCE_TIME_ZONE: 'Europe/Madrid',
    })
    jest.spyOn(Date, 'now').mockReturnValue(start + 35_000)
    jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      expect(input).toBe(auth0JwksUrl)
      return auth0JwksResponse(key)
    })
    state = structuredClone({
      version: 2,
      organizations: [organization, outside],
      people,
      courses: [],
      enrollments: [],
      planningCourses: [course, otherCourse],
      sessions: [session, otherSession, future],
      planningCourseReceipts: [],
    })
    directoryAvailable = true
    directoryRevision = 1
    repository = createTestTeacherSessionRepository()
    directory = createPostgresAdminDirectoryStore({
      readApiUrl: () => directoryUrl,
      readToken: () => 'directory-fixture',
      fetch: async (_url, init) => {
        if (!directoryAvailable) return new Response(null, { status: 503 })
        if (init?.method === 'PATCH') {
          const command = JSON.parse(String(init.body)) as {
            revision: number
            changes: {
              upserts?: { sessions?: AdminDirectoryState['sessions'] }
            }
          }
          if (command.revision !== directoryRevision)
            return new Response(null, { status: 409 })
          for (const updated of command.changes.upserts?.sessions ?? []) {
            state.sessions = state.sessions.map((session) =>
              session.id === updated.id ? updated : session,
            )
          }
          directoryRevision++
          return Response.json({ revision: directoryRevision })
        }
        return Response.json({ revision: directoryRevision, state })
      },
    })
    const fixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ATEMPO_SDK)
      .useValue(
        createSdk({
          adminState: directory,
          readPostgresApiUrl: () => directoryUrl,
          fetch: async (input) => {
            expect(input).toBe(directoryUrl + '/health')
            return Response.json({ status: 'ok' })
          },
          attendanceTimeZone: 'Europe/Madrid',
          attendanceCodeKey: codeKey,
          teacherSessionRepository: repository,
        }),
      )
      .compile()
    app = fixture.createNestApplication()
    configureApp(app)
    await app.init()
  })

  afterEach(async () => {
    await app?.close()
    jest.restoreAllMocks()
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnvironment)) delete process.env[key]
    }
    Object.assign(process.env, originalEnvironment)
  })

  function api() {
    return request(app.getHttpServer())
  }

  const path = '/sessions/' + session.id
  const otherPath = '/sessions/' + otherSession.id

  it('rejects a colliding manual code after the other session closes', async () => {
    await api()
      .post(path + '/open')
      .set(identity(teacher).bearer)
      .expect(200)
    await api()
      .post(otherPath + '/open')
      .set(identity(otherTeacher).bearer)
      .expect(200)
    const code = await api()
      .get(otherPath + '/check-in-code')
      .set(identity(otherTeacher).bearer)
      .expect(200)
    await api()
      .post(otherPath + '/close')
      .set(identity(otherTeacher).bearer)
      .expect(200)
    await api()
      .post('/check-ins')
      .set(identity(student).web)
      .send({ code: code.body.code, session_id: session.id, method: 'manual' })
      .expect(400)
    for (const method of ['qr', undefined] as const) {
      await api()
        .post('/check-ins')
        .set(identity(student).web)
        .send({ code: code.body.code, session_id: session.id, method })
        .expect(400)
    }
    const attendance = await api()
      .get(path + '/attendances')
      .set(identity(teacher).bearer)
      .expect(200)
    expect(attendance.body[0].status).toBe('pending')
    jest.spyOn(Date, 'now').mockReturnValue(start + 65_000)
    const nextCode = await api()
      .get(path + '/check-in-code')
      .set(identity(teacher).bearer)
      .expect(200)
    await api()
      .post('/check-ins')
      .set(identity(student).web)
      .send({
        code: nextCode.body.code,
        session_id: session.id,
        method: 'manual',
      })
      .expect(201)
  })

  it('lists only assigned sessions and the roster enrolled in that course', async () => {
    const response = await api()
      .get('/sessions')
      .query({ date: today })
      .set(identity(teacher).bearer)
      .expect(200)
    expect(response.body).toEqual([
      expect.objectContaining({
        id: session.id,
        courseId: course.id,
        timeZone: 'Europe/Madrid',
        startsAt: today + 'T00:00:00+01:00',
        state: 'scheduled',
      }),
    ])
    await api()
      .get('/courses/' + course.id + '/students')
      .set(identity(teacher).bearer)
      .expect(200, [{ studentId: student.id, name: 'Alumna Prueba' }])
    await api()
      .get(path + '/attendances')
      .set(identity(teacher).bearer)
      .expect(200)
    await api().get(otherPath).set(identity(teacher).bearer).expect(404)
    await api()
      .post(otherPath + '/open')
      .set(identity(teacher).bearer)
      .expect(404)
    await api()
      .get(path + '/check-in-code')
      .set(identity(otherTeacher).bearer)
      .expect(404)
    await api().get('/sessions').set(identity(student).bearer).expect(403)
    await api()
      .get('/sessions')
      .set('Authorization', 'Bearer invalid')
      .expect(401)
  })

  it('persists one arrival in the exact session and retrieves its receipt after closing', async () => {
    const opened = await api()
      .post(path + '/open')
      .set(identity(teacher).bearer)
      .expect(200)
    expect(opened.body.timeZone).toBe('Europe/Madrid')
    const detail = await api()
      .get(path)
      .set(identity(teacher).bearer)
      .expect(200)
    expect(detail.body.timeZone).toBe('Europe/Madrid')
    await api()
      .post(otherPath + '/open')
      .set(identity(otherTeacher).bearer)
      .expect(200)
    const result = await api()
      .get(path + '/check-in-code')
      .set(identity(teacher).bearer)
      .expect(200)
    const attempt = {
      expected_email: student.email,
      session_id: session.id,
      attempt_id: randomUUID(),
    }
    const concurrentCode = await api()
      .get(otherPath + '/check-in-code')
      .set(identity(otherTeacher).bearer)
      .expect(200)
    expect(concurrentCode.body.code).toBe(result.body.code)
    await api()
      .post('/check-ins')
      .set(identity(student).web)
      .send({ code: result.body.code })
      .expect(400)
    for (const method of ['manual', 'qr', undefined] as const) {
      await api()
        .post('/check-ins')
        .set(identity(student).web)
        .send({ ...attempt, code: result.body.code, method })
        .expect(400)
    }
    jest.spyOn(Date, 'now').mockReturnValue(start + 65_000)
    const nextCode = await api()
      .get(path + '/check-in-code')
      .set(identity(teacher).bearer)
      .expect(200)
    const checkIn = () =>
      api()
        .post('/check-ins')
        .set(identity(student).web)
        .send({ ...attempt, code: nextCode.body.code, method: 'qr' })
    const arrivals = await Promise.all([checkIn(), checkIn()])
    expect(arrivals.map(({ status }) => status).sort()).toEqual([200, 201])
    for (const arrival of arrivals) {
      expect(arrival.headers['x-atempo-checkin-session']).toBe(session.id)
      expect(arrival.headers['x-atempo-checkin-date']).toBe(today)
      expect(arrival.body).toMatchObject({
        studentId: student.id,
        checkedInAt: new Date(start + 65_000).toISOString(),
        status: 'present',
      })
    }
    await api()
      .post('/check-ins')
      .set(identity(student).web)
      .send({
        ...attempt,
        code: result.body.code,
        session_id: otherSession.id,
        attempt_id: randomUUID(),
      })
      .expect(400)
    for (const control of [otherStudent, outsideStudent]) {
      await api()
        .post('/check-ins')
        .set(identity(control).web)
        .send({
          ...attempt,
          code: result.body.code,
          expected_email: control.email,
        })
        .expect(400)
      await api()
        .post('/check-ins/receipt')
        .set(identity(control).web)
        .send({ ...attempt, expected_email: control.email })
        .expect(404)
    }
    const other = await api()
      .get(otherPath + '/attendances')
      .set(identity(otherTeacher).bearer)
      .expect(200)
    expect(other.body).toEqual([
      expect.objectContaining({
        studentId: otherStudent.id,
        status: 'pending',
        checkedInAt: null,
      }),
    ])
    await api()
      .post(path + '/close')
      .set(identity(teacher).bearer)
      .expect(200)
    await api()
      .post('/check-ins/receipt')
      .set(identity(student).web)
      .send(attempt)
      .expect('X-Atempo-CheckIn-Session', session.id)
      .expect(200, {
        checkedInAt: arrivals[0].body.checkedInAt,
        updatedAt: arrivals[0].body.updatedAt,
        status: 'present',
      })
    const marks = await api()
      .get(path + '/attendances')
      .set(identity(teacher).bearer)
      .expect(200)
    expect(marks.body).toEqual([
      expect.objectContaining({ studentId: student.id, status: 'present' }),
    ])
    await api()
      .get('/students/me/attendances')
      .set(identity(student).web)
      .expect(200, [
        {
          sessionId: session.id,
          date: today,
          checkedInAt: arrivals[0].body.checkedInAt,
          status: 'present',
        },
      ])
  })

  it('rejects future opening, premature closing, expired codes and codes from closed lists', async () => {
    const clock = jest.spyOn(Date, 'now')
    const teacherBearer = identity(teacher).bearer
    await api()
      .post('/sessions/' + future.id + '/open')
      .set(teacherBearer)
      .expect(409)
    await api()
      .post(path + '/close')
      .set(teacherBearer)
      .expect(409)
    await api()
      .post(path + '/open')
      .set(teacherBearer)
      .expect(200)
    const code = await api()
      .get(path + '/check-in-code')
      .set(teacherBearer)
      .expect(200)
    clock.mockReturnValue(Date.parse(code.body.expiresAt))
    const scan = () =>
      api()
        .post('/check-ins')
        .set(identity(student).web)
        .send({ code: code.body.code, session_id: session.id })
    const expired = await scan().expect(400)
    expect(expired.body.code).toBe('CHECK_IN_CODE_EXPIRED')
    await api()
      .post(path + '/close')
      .set(teacherBearer)
      .expect(200)
    const closed = await scan().expect(400)
    expect(closed.body.code).toBe('CHECK_IN_CODE_INVALID')
    await api()
      .get('/students/me/attendances')
      .set(identity(student).web)
      .expect(200, [
        {
          sessionId: session.id,
          date: today,
          checkedInAt: null,
          status: 'absent',
        },
      ])
  })

  it('retries a failed write and respects a revoked enrollment and assignment', async () => {
    await api()
      .post(path + '/open')
      .set(identity(teacher).bearer)
      .expect(200)
    const code = await api()
      .get(path + '/check-in-code')
      .set(identity(teacher).bearer)
      .expect(200)
    const attempt = {
      expected_email: student.email,
      session_id: session.id,
      attempt_id: randomUUID(),
    }
    const scan = () =>
      api()
        .post('/check-ins')
        .set(identity(student).web)
        .send({ ...attempt, code: code.body.code })
    jest
      .spyOn(repository, 'save')
      .mockResolvedValueOnce(
        err(new AppError('PERSISTENCE', 'Fixture write failure')),
      )
    await scan().expect(503)
    await api()
      .post('/check-ins/receipt')
      .set(identity(student).web)
      .send(attempt)
      .expect(404)
    await scan().expect(201)

    state.planningCourses[0] = {
      ...state.planningCourses[0],
      studentIds: [],
      teacherId: otherTeacher.id,
    }
    await scan().expect(400)
    await api()
      .post('/check-ins/receipt')
      .set(identity(student).web)
      .send(attempt)
      .expect(404)
    await api().get(path).set(identity(teacher).bearer).expect(404)
    await api()
      .get('/students/me/attendances')
      .set(identity(student).web)
      .expect(200, [])
  })

  it('returns an empty connected view and distinguishes a failed directory read', async () => {
    await api()
      .get('/sessions')
      .set(identity(emptyTeacher).bearer)
      .expect(200, [])
    await api()
      .get('/students/me/attendances')
      .set(identity(outsideStudent).web)
      .expect(200, [])
    directoryAvailable = false
    await api().get('/sessions').set(identity(emptyTeacher).bearer).expect(503)
    await api()
      .get('/students/me/attendances')
      .set(identity(outsideStudent).web)
      .expect(503)
    directoryAvailable = true
    await api()
      .get('/sessions')
      .set(identity(emptyTeacher).bearer)
      .expect(200, [])
  })
})
