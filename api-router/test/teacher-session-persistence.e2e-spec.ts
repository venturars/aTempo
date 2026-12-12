import { INestApplication, Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { createSdk } from 'atempo-sdk'
import type { AttendanceRecord, TeacherSessionWrite } from 'atempo-sdk'
import request from 'supertest'
import type { App } from 'supertest/types'
import { AuthService } from '../src/auth/auth.service'
import { configureApp } from '../src/configure-app'
import { MockApiModule } from '../src/mock-api/mock-api.module'
import { sampleSession } from '../src/mock-api/sample-data'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import { createTestTeacherSessionRepository } from './support/teacher-session-repository'

const day = '2026-11-30'
const nextDay = '2026-12-01'
const openedAt = Date.parse(`${day}T08:05:00Z`)
const sessionPath = `/sessions/session-${day}`
const attendancePath = `${sessionPath}/attendances`
const teacher = { Authorization: 'Bearer test-teacher' }
const student = { Authorization: 'Bearer test-student' }
const victor = 'student-victor-chang'
const diego = 'student-diego-molero'
const testSqliteUrl = process.env.ATEMPO_TEST_SQLITE_URL
const sqliteBackends = [
  { backend: 'repository double', url: undefined },
  ...(testSqliteUrl === undefined
    ? []
    : [{ backend: 'SQLite over HTTP', url: testSqliteUrl }]),
]

describe('Teacher session persistence (e2e)', () => {
  let app: INestApplication<App> | undefined

  async function restartRouter(input: Parameters<typeof createSdk>[0]) {
    await app?.close()
    const moduleRef = await Test.createTestingModule({
      imports: [MockApiModule],
    })
      .overrideProvider(ATEMPO_SDK)
      .useValue(createSdk(input))
      .overrideProvider(AuthService)
      .useValue({
        getCheckInEmail: async () => 'ada.lopez@clase.test',
        getCheckInStudentEmail: async (bearer: string) =>
          bearer === 'Bearer victor'
            ? 'victor-chang@atempo.test'
            : 'ada.lopez@clase.test',
      })
      .compile()
    app = moduleRef.createNestApplication()
    configureApp(app)
    await app.init()
    return request(app.getHttpServer())
  }

  afterEach(async () => {
    await app?.close()
    app = undefined
    jest.restoreAllMocks()
  })

  it.each(sqliteBackends)(
    'restores the open and closed session after a restart with $backend',
    async ({ url }) => {
      const clock = jest.spyOn(Date, 'now').mockReturnValue(openedAt)
      const input =
        url === undefined
          ? {
              teacherSessionRepository: createTestTeacherSessionRepository(),
            }
          : { readSqliteApiUrl: () => url }
      let router = await restartRouter(input)

      const opened = await router
        .post(`${sessionPath}/open`)
        .set(teacher)
        .expect(200)
      const code = await router
        .get(`${sessionPath}/check-in-code`)
        .set(teacher)
        .expect(200)
      const arrival = await router
        .post('/check-ins')
        .set(student)
        .send({ code: code.body.code })
        .expect(201)
      const correction = await router
        .put(`${attendancePath}/${victor}`)
        .set(teacher)
        .send({
          status: 'late',
          checkedInAt: null,
          reason: 'Prueba de corrección',
        })
        .expect(200)
      expect(correction.body).toMatchObject({
        checkedInAt: null,
        updatedBy: 'teacher-ventura-rodriguez',
        updatedAt: new Date(openedAt).toISOString(),
        reason: 'Prueba de corrección',
      })
      const confirmed = await router
        .get(attendancePath)
        .set(teacher)
        .expect(200)

      router = await restartRouter(input)
      const restored = await router
        .get(`/sessions?date=${day}`)
        .set(teacher)
        .expect(200)
      expect(restored.body).toEqual([opened.body])
      const attendances = await router
        .get(attendancePath)
        .set(teacher)
        .expect(200)
      expect(attendances.body).toEqual(confirmed.body)
      const repeat = await router
        .post('/check-ins')
        .set(student)
        .send({ code: code.body.code })
        .expect(200)
      expect(repeat.body).toEqual(arrival.body)
      clock.mockReturnValue(openedAt + 90_000)
      const expired = await router
        .post('/check-ins')
        .set(student)
        .send({ code: code.body.code })
        .expect(400)
      expect(expired.body.code).toBe('CHECK_IN_CODE_EXPIRED')

      const closed = await router
        .post(`${sessionPath}/close`)
        .set(teacher)
        .expect(200)
      expect(closed.body.state).toBe('closed')
      const explicitTime = `${day}T09:18:00+01:00`
      const afterCloseCorrection = await router
        .put(`${attendancePath}/${diego}`)
        .set(teacher)
        .send({ status: 'present', checkedInAt: explicitTime })
        .expect(200)
      expect(afterCloseCorrection.body).toMatchObject({
        checkedInAt: explicitTime,
        reason: null,
      })
      const confirmedAfterClose = await router
        .get(attendancePath)
        .set(teacher)
        .expect(200)

      clock.mockReturnValue(Date.parse(`${nextDay}T08:05:00Z`))
      router = await restartRouter(input)
      const history = await router
        .get(`/sessions?date=${day}`)
        .set(teacher)
        .expect(200)
      expect(history.body).toEqual([closed.body])
      const today = await router
        .get(`/sessions?date=${nextDay}`)
        .set(teacher)
        .expect(200)
      expect(today.body).toEqual([sampleSession(nextDay)])
      const final = await router.get(attendancePath).set(teacher).expect(200)
      expect(final.body).toEqual(confirmedAfterClose.body)
      expect(final.body).toEqual(
        expect.arrayContaining([
          arrival.body,
          correction.body,
          afterCloseCorrection.body,
          expect.objectContaining({
            studentId: 'student-diego-torres',
            status: 'absent',
          }),
        ]),
      )
    },
  )

  it.each(sqliteBackends)(
    'recovers only the original web attempt after expiry, correction and restart with $backend',
    async ({ url }) => {
      const date = '2026-12-03'
      const instant = Date.parse(`${date}T08:03:00Z`)
      const clock = jest.spyOn(Date, 'now').mockReturnValue(instant)
      const input =
        url === undefined
          ? { teacherSessionRepository: createTestTeacherSessionRepository() }
          : { readSqliteApiUrl: () => url }
      let router = await restartRouter(input)
      const path = `/sessions/session-${date}`
      const web = {
        Cookie: 'atempo_access=ada',
        Origin: process.env.ATEMPO_WEB_ORIGIN || 'http://localhost:5191',
      }
      const identity = {
        expected_email: 'ada.lopez@clase.test',
        attempt_id: 'eca4b3b0-b792-42d7-baa0-dfb0bf58fdbb',
      }
      const another = {
        ...identity,
        attempt_id: '672b2075-d4e6-40ce-b45c-ef832d6f89d4',
      }
      await router.post(`${path}/open`).set(teacher).expect(200)
      const {
        body: { code },
      } = await router.get(`${path}/check-in-code`).set(teacher).expect(200)
      const arrival = await router
        .post('/check-ins')
        .set(web)
        .send({ ...identity, code })
        .expect(201)
      const originalReceipt = {
        status: arrival.body.status,
        checkedInAt: arrival.body.checkedInAt,
        updatedAt: arrival.body.updatedAt,
      }
      await router
        .post('/check-ins')
        .set(web)
        .send({ ...another, code })
        .expect(200)
      await router
        .put(`${path}/attendances/student-ada-lopez`)
        .set(teacher)
        .send({ status: 'absent', reason: 'Corrección de prueba' })
        .expect(200)
      await router
        .post('/check-ins')
        .set(web)
        .send({ ...another, code })
        .expect(200)
        .expect(({ body }) =>
          expect(body).toMatchObject({
            status: 'absent',
            reason: null,
            updatedBy: null,
          }),
        )
      router = await restartRouter(input)
      await router
        .get(`${path}/check-in-code`)
        .set(teacher)
        .expect(200)
        .expect(({ body }) => expect(body.code).toBe(code))
      await router
        .post('/check-ins/receipt')
        .set(web)
        .send(identity)
        .expect(200, originalReceipt)

      clock.mockReturnValue(instant + 240_000)
      await router
        .post('/check-ins')
        .set(student)
        .send({ code })
        .expect(400)
        .expect(({ body }) => expect(body.code).toBe('CHECK_IN_CODE_EXPIRED'))
      await router.post(`${path}/close`).set(teacher).expect(200)
      const originalList = await router
        .get(`${path}/attendances`)
        .set(teacher)
        .expect(200)
      expect(JSON.stringify(originalList.body)).not.toContain(
        identity.attempt_id,
      )

      router = await restartRouter(input)
      await router
        .post('/check-ins/receipt')
        .set(web)
        .send({ ...identity, session_id: `session-${date}` })
        .expect(200, originalReceipt)
      const missing = await router
        .post('/check-ins/receipt')
        .set(web)
        .send(another)
        .expect(404)
      expect(missing.body.code).toBe('CHECK_IN_RECEIPT_NOT_FOUND')
      await router
        .post('/check-ins/receipt')
        .set(web)
        .send({ ...identity, session_id: 'session-unrelated' })
        .expect(404, missing.body)
      await router
        .post('/check-ins/receipt')
        .set({ ...web, Cookie: 'atempo_access=victor' })
        .send({ ...identity, expected_email: 'victor-chang@atempo.test' })
        .expect(404, missing.body)
      await router
        .get(`${path}/attendances`)
        .set(teacher)
        .expect(200, originalList.body)
    },
  )

  describe('check-in with duplicate attendance records', () => {
    const pending: AttendanceRecord = {
      studentId: 'student-ada-lopez',
      name: 'Ada López',
      status: 'pending',
      checkedInAt: null,
      updatedBy: null,
      updatedAt: null,
      reason: null,
    }
    const earlierTime = new Date(openedAt + 1_000).toISOString()
    const previousArrival: AttendanceRecord = {
      ...pending,
      status: 'present',
      checkedInAt: earlierTime,
      updatedBy: pending.studentId,
      updatedAt: earlierTime,
    }
    const otherStudent: AttendanceRecord = {
      ...pending,
      studentId: victor,
      name: 'Victor Chang',
      status: 'absent',
      updatedBy: 'teacher-ventura-rodriguez',
      updatedAt: earlierTime,
      reason: 'Ausencia confirmada',
    }
    const scanTime = openedAt + 10_000

    async function startWithRecords(records: AttendanceRecord[]) {
      const clock = jest.spyOn(Date, 'now').mockReturnValue(scanTime)
      const repository = createTestTeacherSessionRepository()
      const session = { ...sampleSession(day), state: 'open' as const }
      await repository.save({ revision: null, openedAt, session, records })
      const router = await restartRouter({
        teacherSessionRepository: repository,
      })
      const code = await router
        .get(`${sessionPath}/check-in-code`)
        .set(teacher)
        .expect(200)
      function scan() {
        return router
          .post('/check-ins')
          .set(student)
          .send({ code: code.body.code })
      }
      async function readToday() {
        const today = await router.get(attendancePath).set(teacher).expect(200)
        return today.body.filter(
          (record: AttendanceRecord) => record.studentId === pending.studentId,
        )
      }
      async function readStored() {
        const found = await repository.findById(session.id)
        if (!found.ok || found.value === null) {
          throw new Error('Expected the seeded session in the repository')
        }
        return found.value
      }
      return { clock, scan, readToday, readStored }
    }

    it('returns the last confirmed arrival and preserves the stored session', async () => {
      const { scan, readToday, readStored } = await startWithRecords([
        pending,
        previousArrival,
        otherStudent,
      ])
      const before = structuredClone(await readStored())
      expect(await readToday()).toEqual([previousArrival])

      const repeated = await scan().expect(200)
      expect(repeated.body).toEqual(previousArrival)
      expect(await readStored()).toEqual(before)
    })

    it('confirms the last pending mark once and replays the new arrival', async () => {
      const { clock, scan, readToday, readStored } = await startWithRecords([
        previousArrival,
        pending,
        otherStudent,
      ])
      const before = await readStored()
      expect(await readToday()).toEqual([pending])

      const arrival = await scan().expect(201)
      const checkedInAt = new Date(scanTime).toISOString()
      expect(arrival.body).toEqual({
        ...previousArrival,
        checkedInAt,
        updatedAt: checkedInAt,
      })
      clock.mockReturnValue(scanTime + 10_000)
      const repeated = await scan().expect(200)
      expect(repeated.body).toEqual(arrival.body)
      expect(await readToday()).toEqual([arrival.body])
      const stored = await readStored()
      expect(stored.revision).toBe(before.revision + 1)
      expect(stored.records).toHaveLength(2)
      expect(stored.records).toEqual(
        expect.arrayContaining([arrival.body, otherStudent]),
      )
    })
  })

  it('reapplies a concurrent correction to the latest revision', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(openedAt)
    const repository = createTestTeacherSessionRepository()
    const router = await restartRouter({ teacherSessionRepository: repository })
    await router.post(`${sessionPath}/open`).set(teacher).expect(200)

    const originalSave = repository.save
    let releaseWrites: () => void
    const bothWriting = new Promise<void>((resolve) => {
      releaseWrites = resolve
    })
    let writing = 0
    async function waitForBothWrites(write: TeacherSessionWrite) {
      writing += 1
      if (writing === 2) {
        releaseWrites()
      }
      await bothWriting
      return originalSave(write)
    }
    const save = jest
      .spyOn(repository, 'save')
      .mockImplementationOnce(waitForBothWrites)
      .mockImplementationOnce(waitForBothWrites)

    const [first, second] = await Promise.all([
      router
        .put(`${attendancePath}/${victor}`)
        .set(teacher)
        .send({ status: 'absent', reason: 'Primera corrección' })
        .expect(200),
      router
        .put(`${attendancePath}/${diego}`)
        .set(teacher)
        .send({ status: 'present', reason: 'Segunda corrección' })
        .expect(200),
    ])
    expect(save).toHaveBeenCalledTimes(3)

    const repeatedOpen = await router
      .post(`${sessionPath}/open`)
      .set(teacher)
      .expect(409)
    expect(repeatedOpen.body.code).toBe('SESSION_NOT_SCHEDULED')
    const attendance = await router.get(attendancePath).set(teacher).expect(200)
    expect(attendance.body).toEqual(
      expect.arrayContaining([first.body, second.body]),
    )
  })

  it('does not move a check-in to another session after a concurrent close', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(openedAt)
    const repository = createTestTeacherSessionRepository()
    const router = await restartRouter({ teacherSessionRepository: repository })
    await router.post(`${sessionPath}/open`).set(teacher).expect(200)

    clock.mockReturnValue(Date.parse(`${nextDay}T08:05:00Z`))
    const nextSessionPath = `/sessions/session-${nextDay}`
    await router.post(`${nextSessionPath}/open`).set(teacher).expect(200)
    const code = await router
      .get(`${sessionPath}/check-in-code`)
      .set(teacher)
      .expect(200)
    const before = await router
      .get(`${nextSessionPath}/attendances`)
      .set(teacher)
      .expect(200)

    const originalSave = repository.save
    jest.spyOn(repository, 'save').mockImplementationOnce(async (write) => {
      expect(write.session.id).toBe(`session-${day}`)
      await router.post(`${sessionPath}/close`).set(teacher).expect(200)
      return originalSave(write)
    })

    const arrival = await router
      .post('/check-ins')
      .set(student)
      .send({ code: code.body.code })
      .expect(400)
    expect(arrival.body.code).toBe('CHECK_IN_CODE_INVALID')
    const after = await router
      .get(`${nextSessionPath}/attendances`)
      .set(teacher)
      .expect(200)
    expect(after.body).toEqual(before.body)
  })

  it('reports an unavailable store without logging data and recovers the confirmed state', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(openedAt)
    const logError = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {})
    const session = { ...sampleSession(day), state: 'open' }
    const confirmed = { revision: 1, openedAt, session, records: [] }
    const sqliteFetch = jest.fn(
      async () => new Response(JSON.stringify(confirmed)),
    )
    const router = await restartRouter({
      readSqliteApiUrl: () => 'http://sqlite.test',
      sqliteFetch,
    })

    const before = await router.get(sessionPath).set(teacher).expect(200)
    sqliteFetch.mockRejectedValueOnce(new Error('fixture connection details'))
    const unavailable = await router.get(sessionPath).set(teacher).expect(503)
    expect(unavailable.body.code).toBe('SERVICE_UNAVAILABLE')
    const beforeCorrection = sqliteFetch.mock.calls.length
    const invalid = await router
      .put(`/sessions/unknown/attendances/${victor}`)
      .set(teacher)
      .send({ status: 'absent', checkedInAt: `${day}T09:18:00+01:00` })
      .expect(400)
    expect(invalid.body.code).toBe('VALIDATION_FAILED')
    expect(sqliteFetch).toHaveBeenCalledTimes(beforeCorrection)

    // La lectura previa a la escritura funciona, pero SQLite rechaza el PUT.
    sqliteFetch
      .mockClear()
      .mockImplementationOnce(
        async () => new Response(JSON.stringify(confirmed)),
      )
      .mockImplementationOnce(async () => new Response(null, { status: 503 }))
    const failed = await router
      .put(`${attendancePath}/${victor}`)
      .set(teacher)
      .send({ status: 'present', reason: 'fixture correction details' })
      .expect(503)
    expect(failed.body.code).toBe('SERVICE_UNAVAILABLE')
    expect(sqliteFetch).toHaveBeenCalledTimes(2)
    expect(logError.mock.calls.flat().join(' ')).not.toMatch(
      /fixture (connection|correction) details/,
    )
    const recovered = await router.get(sessionPath).set(teacher).expect(200)
    expect(recovered.body).toEqual(before.body)
  })
})
