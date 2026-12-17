import { createHmac, randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createSdk } from './create-sdk'
import { createPostgresAdminDirectoryStore } from '../infrastructure/postgres-admin-directory-store'
import { AppError } from '../shared/app-error'
import { err } from '../shared/result'

const postgresUrl = process.env.ATEMPO_INTEGRATION_POSTGRES_URL
const sqliteUrl = process.env.ATEMPO_INTEGRATION_SQLITE_URL
const restartPath = process.env.ATEMPO_RESERVATION_RESTART_PATH
// Only the isolated, tmpfs-backed Compose fixture may be reset by this suite.
const enabled = postgresUrl !== undefined || sqliteUrl !== undefined
const postgresToken = 'integration-token'
const sqliteToken = 'integration-sqlite-token'
const date = '2026-12-13'
const morning = Date.parse(`${date}T09:00:00Z`)

type Deferred = { promise: Promise<void>; resolve: () => void }
function deferred(): Deferred {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

;(enabled ? describe : describe.skip)(
  'reservation against independent PostgreSQL and SQLite services',
  () => {
    jest.setTimeout(60000)
    const pg = postgresUrl ?? ''
    const sqlite = sqliteUrl ?? ''
    const store = () =>
      createPostgresAdminDirectoryStore({
        readApiUrl: () => pg,
        readToken: () => postgresToken,
      })
    const headers = {
      Authorization: `Bearer ${postgresToken}`,
      'Content-Type': 'application/json',
    }
    let organizationId: string
    let courseId: string
    let sessionId: string

    beforeAll(() => {
      if (pg !== 'http://it-pg-api:3001' || sqlite !== 'http://it-sqlite:3002')
        throw new Error(
          'Integration tests require the isolated Compose services',
        )
    })

    beforeEach(async () => {
      organizationId = randomUUID()
      courseId = randomUUID()
      sessionId = randomUUID()
      const adminId = randomUUID()
      const teacherId = randomUUID()
      const current = await store().read()
      if (!current.ok) throw current.error
      const person = (id: string, email: string, role: string) => ({
        id,
        organizationId,
        identificationDocument: id,
        email,
        firstName: 'Prueba',
        lastName: 'Integracion',
        birthDate: null,
        phone: null,
        invitationStatus: 'active',
        roles: [role],
      })
      const state = {
        version: 1,
        organizations: [
          { id: organizationId, name: 'Integracion', taxId: 'B87654321' },
        ],
        people: [
          person(adminId, 'admin@integration.test', 'organization_admin'),
          person(teacherId, 'teacher@integration.test', 'teacher'),
        ],
        courses: [],
        enrollments: [],
        planningCourses: [
          {
            id: courseId,
            organizationId,
            name: 'Curso',
            teacherId,
            studentIds: [],
            version: 1,
          },
        ],
        sessions: [
          {
            id: sessionId,
            organizationId,
            courseId,
            date,
            startsAt: '09:00',
            endsAt: '10:00',
            room: 'Aula',
            version: 1,
          },
        ],
      }
      const seeded = await fetch(`${pg}/internal/admin-directory-state`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ revision: current.value.revision, state }),
      })
      if (seeded.status !== 204)
        throw new Error(`seed failed: ${seeded.status} ${await seeded.text()}`)
    })

    function client(
      options: {
        now?: number
        sqliteFetch?: typeof fetch
        failDirectorySave?: boolean
      } = {},
    ) {
      return createSdk({
        adminState: options.failDirectorySave
          ? {
              ...store(),
              save: async () =>
                err(new AppError('PERSISTENCE', 'injected failure')),
            }
          : store(),
        readSqliteApiUrl: () => sqlite,
        readSqliteServiceToken: () => sqliteToken,
        sqliteFetch: options.sqliteFetch,
        attendanceTimeZone: 'UTC',
        now: () => options.now ?? morning,
      })
    }
    function open(sdk: ReturnType<typeof client>) {
      return sdk.plannedAttendance.openSession({
        actorEmail: 'teacher@integration.test',
        sessionId,
      })
    }
    function edit(sdk: ReturnType<typeof client>) {
      return sdk.modifyScheduledSession({
        actorEmail: 'admin@integration.test',
        organizationId,
        courseId,
        sessionId,
        date,
        startsAt: '11:00',
        endsAt: '12:00',
        room: 'Aula',
        version: 1,
      })
    }
    async function persisted() {
      const result = await store().read()
      if (!result.ok || !result.value.state)
        throw new Error('directory unavailable')
      return result.value.state.sessions.find((item) => item.id === sessionId)
    }
    async function sqliteSession() {
      return fetch(`${sqlite}/teacher-sessions/${sessionId}`, {
        headers: { Authorization: `Bearer ${sqliteToken}` },
      })
    }

    async function restartSqlite() {
      if (!restartPath?.startsWith('/work/.integration-tmp/'))
        throw new Error('Restart requires the isolated test coordinator')
      const request = join(restartPath, randomUUID())
      await writeFile(`${request}.request`, 'restart')
      const deadline = Date.now() + 40_000
      while (Date.now() < deadline) {
        try {
          const result = JSON.parse(
            await readFile(`${request}.done`, 'utf8'),
          ) as {
            sameContainer: boolean
            sameVolume: boolean
            restarted: boolean
            error?: string
          }
          if (result.error) throw new Error(result.error)
          expect(result).toMatchObject({
            sameContainer: true,
            sameVolume: true,
            restarted: true,
          })
          return
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      throw new Error('Timed out waiting for the isolated SQLite restart')
    }

    ;(restartPath ? it : it.skip)(
      'persists the fence across a SQLite service restart before the delayed write',
      async () => {
        const entered = deferred()
        const release = deferred()
        const statuses: number[] = []
        const delayedFetch: typeof fetch = async (input, init) => {
          if (
            init?.method === 'PUT' &&
            String(input).endsWith(`/teacher-sessions/${sessionId}`)
          ) {
            entered.resolve()
            await release.promise
            // Model a server-side write that continues after the client timeout.
            const response = await fetch(input, { ...init, signal: undefined })
            statuses.push(response.status)
            return response
          }
          return fetch(input, init)
        }
        const opening = open(client({ sqliteFetch: delayedFetch }))
        const admin = client({ now: morning + 86_400_000 })
        try {
          await entered.promise
          expect((await persisted())?.attendanceFrozen).toBe(true)
          expect((await edit(admin)).ok).toBe(true)
          const before = await store().read()
          if (!before.ok) throw before.error
          await restartSqlite()
          const after = await store().read()
          if (!after.ok) throw after.error
          expect(after.value.revision).toBe(before.value.revision)
          expect(await persisted()).toMatchObject({
            version: 2,
            attendanceFrozen: false,
            startsAt: '11:00',
          })
        } finally {
          release.resolve()
        }
        expect((await opening).ok).toBe(false)
        expect(statuses).toContain(409)
        expect((await sqliteSession()).status).toBe(404)
      },
    )

    ;(restartPath ? it : it.skip)(
      'retains a saved list and its PostgreSQL protection after a SQLite service restart',
      async () => {
        expect((await open(client())).ok).toBe(true)
        const before = await sqliteSession()
        expect(before.status).toBe(200)
        const snapshot: unknown = await before.json()
        const directory = await store().read()
        if (!directory.ok) throw directory.error
        expect(await persisted()).toMatchObject({
          version: 1,
          attendanceFrozen: true,
        })
        await restartSqlite()
        const after = await sqliteSession()
        expect(after.status).toBe(200)
        expect(await after.json()).toEqual(snapshot)
        const restored = await store().read()
        if (!restored.ok) throw restored.error
        expect(restored.value.revision).toBe(directory.value.revision)
        const admin = client({ now: morning + 86_400_000 })
        expect((await edit(admin)).ok).toBe(false)
        expect(
          (
            await admin.removeScheduledSession({
              actorEmail: 'admin@integration.test',
              organizationId,
              courseId,
              sessionId,
            })
          ).ok,
        ).toBe(false)
        expect(
          (
            await admin.removePlanningCourse({
              actorEmail: 'admin@integration.test',
              organizationId,
              courseId,
            })
          ).ok,
        ).toBe(false)
        expect(await persisted()).toMatchObject({
          version: 1,
          attendanceFrozen: true,
        })
      },
    )

    it('fences a delayed first write before an independent client edits the next day', async () => {
      const entered = deferred()
      const release = deferred()
      const delayedFetch: typeof fetch = async (input, init) => {
        if (
          init?.method === 'PUT' &&
          String(input).endsWith(`/teacher-sessions/${sessionId}`)
        ) {
          entered.resolve()
          await release.promise
        }
        return fetch(input, init)
      }
      const opener = client({ sqliteFetch: delayedFetch })
      const admin = client({ now: morning + 86_400_000 })
      const opening = open(opener)
      let frozenRevision = 0
      try {
        await entered.promise
        const frozen = await store().read()
        if (!frozen.ok) throw frozen.error
        frozenRevision = frozen.value.revision
        expect((await persisted())?.attendanceFrozen).toBe(true)
        expect((await edit(admin)).ok).toBe(true)
      } finally {
        release.resolve()
      }
      expect((await opening).ok).toBe(false)
      expect(await persisted()).toMatchObject({
        version: 2,
        attendanceFrozen: false,
        startsAt: '11:00',
      })
      const after = await store().read()
      if (!after.ok) throw after.error
      expect(after.value.revision).toBeGreaterThan(frozenRevision)
      expect((await sqliteSession()).status).toBe(404)
    })

    it.each(['session', 'course'] as const)(
      'fences a delayed first write before an independent client deletes the %s',
      async (kind) => {
        const entered = deferred()
        const release = deferred()
        const delayedFetch: typeof fetch = async (input, init) => {
          if (
            init?.method === 'PUT' &&
            String(input).endsWith(`/teacher-sessions/${sessionId}`)
          ) {
            entered.resolve()
            await release.promise
          }
          return fetch(input, init)
        }
        const opening = open(client({ sqliteFetch: delayedFetch }))
        const admin = client({ now: morning + 86_400_000 })
        try {
          await entered.promise
          const result =
            kind === 'session'
              ? await admin.removeScheduledSession({
                  actorEmail: 'admin@integration.test',
                  organizationId,
                  courseId,
                  sessionId,
                })
              : await admin.removePlanningCourse({
                  actorEmail: 'admin@integration.test',
                  organizationId,
                  courseId,
                })
          expect(result.ok).toBe(true)
        } finally {
          release.resolve()
        }
        expect((await opening).ok).toBe(false)
        expect(await persisted()).toBeUndefined()
        expect((await sqliteSession()).status).toBe(404)
      },
    )

    it('rejects a colliding code after closure using both real stores', async () => {
      const current = await store().read()
      if (!current.ok || !current.value.state)
        throw new Error('directory unavailable')
      const { planningCourseReceipts: _receipts, ...storedState } =
        current.value.state
      void _receipts
      const state = { ...storedState, version: 1 }
      const studentId = randomUUID()
      const otherCourseId = randomUUID()
      const period = Math.floor(Date.parse('2026-12-12T23:00:35Z') / 30_000)
      const seen = new Map<number, string>()
      let firstId = ''
      let secondId = ''
      for (let count = 0; count < 50_000 && !secondId; count += 1) {
        const id = randomUUID()
        const code =
          createHmac('sha256', 'collision-fixture')
            .update(`atempo:check-in:${id}:${period}`)
            .digest()
            .readUInt32BE(0) % 1_000_000
        const previous = seen.get(code)
        if (previous) {
          firstId = previous
          secondId = id
        } else seen.set(code, id)
      }
      if (!secondId) throw new Error('could not generate a code collision')
      const course = state.planningCourses[0]
      const session = state.sessions[0]
      state.people.push({
        id: studentId,
        organizationId,
        identificationDocument: studentId,
        email: 'student@integration.test',
        firstName: 'Alumna',
        lastName: 'Prueba',
        birthDate: null,
        phone: null,
        invitationStatus: 'active',
        roles: ['student'],
      })
      state.planningCourses = [
        { ...course, studentIds: [studentId] },
        { ...course, id: otherCourseId, studentIds: [] },
      ]
      state.sessions = [
        { ...session, id: firstId, date: '2026-12-12' },
        {
          ...session,
          id: secondId,
          courseId: otherCourseId,
          date: '2026-12-12',
        },
      ]
      const seeded = await fetch(`${pg}/internal/admin-directory-state`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ revision: current.value.revision, state }),
      })
      if (seeded.status !== 204)
        throw new Error(
          `collision seed failed: ${seeded.status} ${await seeded.text()}`,
        )
      const sdk = createSdk({
        adminState: store(),
        readSqliteApiUrl: () => sqlite,
        readSqliteServiceToken: () => sqliteToken,
        attendanceTimeZone: 'UTC',
        attendanceCodeKey: 'collision-fixture',
        now: () => Date.parse('2026-12-12T23:00:35Z'),
      })
      const teacher = 'teacher@integration.test'
      expect(
        (
          await sdk.plannedAttendance.openSession({
            actorEmail: teacher,
            sessionId: firstId,
          })
        ).ok,
      ).toBe(true)
      expect(
        (
          await sdk.plannedAttendance.openSession({
            actorEmail: teacher,
            sessionId: secondId,
          })
        ).ok,
      ).toBe(true)
      const firstCode = await sdk.plannedAttendance.checkInCode({
        actorEmail: teacher,
        sessionId: firstId,
      })
      const secondCode = await sdk.plannedAttendance.checkInCode({
        actorEmail: teacher,
        sessionId: secondId,
      })
      if (!firstCode.ok || !secondCode.ok) throw new Error('code unavailable')
      expect(firstCode.value.code).toBe(secondCode.value.code)
      expect(
        (
          await sdk.plannedAttendance.closeSession({
            actorEmail: teacher,
            sessionId: secondId,
          })
        ).ok,
      ).toBe(true)
      expect(
        (
          await sdk.plannedAttendance.checkIn({
            actorEmail: 'student@integration.test',
            code: secondCode.value.code,
          })
        ).ok,
      ).toBe(false)
      const attendance = await sdk.plannedAttendance.listAttendances({
        actorEmail: teacher,
        sessionId: firstId,
      })
      if (!attendance.ok) throw attendance.error
      expect(attendance.value[0].status).toBe('pending')
    })

    it('rechecks a concurrent colliding opening before saving an arrival', async () => {
      const current = await store().read()
      if (!current.ok) throw current.error
      if (current.value.state === null)
        throw new Error('missing directory state')
      const { planningCourseReceipts: _receipts, ...storedState } =
        current.value.state
      void _receipts
      const state = { ...storedState, version: 1 }
      const studentId = randomUUID()
      const period = Math.floor(morning / 30_000)
      const seen = new Map<number, string>()
      let firstId = ''
      let secondId = ''
      for (let count = 0; count < 50_000 && !secondId; count += 1) {
        const id = randomUUID()
        const code =
          createHmac('sha256', 'collision-fixture')
            .update(`atempo:check-in:${id}:${period}`)
            .digest()
            .readUInt32BE(0) % 1_000_000
        const previous = seen.get(code)
        if (previous) {
          firstId = previous
          secondId = id
        } else seen.set(code, id)
      }
      if (!secondId) throw new Error('could not generate a code collision')
      state.people.push({
        id: studentId,
        organizationId,
        identificationDocument: studentId,
        email: 'student@integration.test',
        firstName: 'Alumna',
        lastName: 'Prueba',
        birthDate: null,
        phone: null,
        invitationStatus: 'active',
        roles: ['student'],
      })
      state.planningCourses = [
        { ...state.planningCourses[0], studentIds: [studentId] },
      ]
      state.sessions = [
        { ...state.sessions[0], id: firstId },
        { ...state.sessions[0], id: secondId },
      ]
      const seeded = await fetch(`${pg}/internal/admin-directory-state`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ revision: current.value.revision, state }),
      })
      if (seeded.status !== 204)
        throw new Error(`collision seed failed: ${seeded.status}`)
      const waiting = deferred()
      const release = deferred()
      const interceptedFetch: typeof fetch = async (input, init) => {
        if (
          init?.method === 'PUT' &&
          String(input).endsWith(`/teacher-sessions/${firstId}`)
        ) {
          const body = JSON.parse(String(init.body)) as {
            expectedStates?: unknown
          }
          if (body.expectedStates !== undefined) {
            waiting.resolve()
            await release.promise
          }
        }
        return fetch(input, init)
      }
      let instant = morning
      const sdk = (sqliteFetch?: typeof fetch) =>
        createSdk({
          adminState: store(),
          readSqliteApiUrl: () => sqlite,
          readSqliteServiceToken: () => sqliteToken,
          sqliteFetch,
          attendanceTimeZone: 'UTC',
          attendanceCodeKey: 'collision-fixture',
          now: () => instant,
        })
      const firstClient = sdk(interceptedFetch)
      const secondClient = sdk()
      const teacher = 'teacher@integration.test'
      expect(
        (
          await firstClient.plannedAttendance.openSession({
            actorEmail: teacher,
            sessionId: firstId,
          })
        ).ok,
      ).toBe(true)
      const code = await firstClient.plannedAttendance.checkInCode({
        actorEmail: teacher,
        sessionId: firstId,
      })
      if (!code.ok) throw code.error
      const pending = firstClient.plannedAttendance.checkIn({
        actorEmail: 'student@integration.test',
        sessionId: firstId,
        code: code.value.code,
      })
      await waiting.promise
      try {
        expect(
          (
            await secondClient.plannedAttendance.openSession({
              actorEmail: teacher,
              sessionId: secondId,
            })
          ).ok,
        ).toBe(true)
      } finally {
        release.resolve()
      }
      expect((await pending).ok).toBe(false)
      const attendance = await firstClient.plannedAttendance.listAttendances({
        actorEmail: teacher,
        sessionId: firstId,
      })
      if (!attendance.ok) throw attendance.error
      expect(attendance.value[0].status).toBe('pending')
      expect(
        (
          await secondClient.plannedAttendance.closeSession({
            actorEmail: teacher,
            sessionId: secondId,
          })
        ).ok,
      ).toBe(true)
      instant += 31_000
      const freshCode = await firstClient.plannedAttendance.checkInCode({
        actorEmail: teacher,
        sessionId: firstId,
      })
      if (!freshCode.ok) throw freshCode.error
      const attemptId = randomUUID()
      const arrival = await firstClient.plannedAttendance.checkIn({
        actorEmail: 'student@integration.test',
        sessionId: firstId,
        code: freshCode.value.code,
        attemptId,
      })
      if (!arrival.ok) throw arrival.error
      expect(arrival.value.created).toBe(true)
      expect(
        (
          await firstClient.plannedAttendance.closeSession({
            actorEmail: teacher,
            sessionId: firstId,
          })
        ).ok,
      ).toBe(true)
      instant += 31_000
      // Solo se consulta el recibo: el código anterior ya caducó y no se reenvía.
      const receipt = await secondClient.plannedAttendance.getCheckInReceipt({
        actorEmail: 'student@integration.test',
        sessionId: firstId,
        attemptId,
      })
      if (!receipt.ok) throw receipt.error
      expect(receipt.value).toMatchObject({
        sessionId: firstId,
        receipt: {
          checkedInAt: arrival.value.record.checkedInAt,
          status: arrival.value.record.status,
        },
      })
    })

    it('keeps a saved list frozen when its write response is lost', async () => {
      const lostResponseFetch: typeof fetch = async (input, init) => {
        const response = await fetch(input, init)
        if (
          init?.method === 'PUT' &&
          String(input).endsWith(`/teacher-sessions/${sessionId}`) &&
          response.ok
        )
          throw new Error('simulated lost response')
        return response
      }
      expect((await open(client({ sqliteFetch: lostResponseFetch }))).ok).toBe(
        false,
      )
      const stored = await sqliteSession()
      expect(stored.status).toBe(200)
      expect(await stored.json()).toMatchObject({
        session: {
          id: sessionId,
          state: 'open',
          startsAt: `${date}T09:00:00+00:00`,
        },
      })
      const admin = client({ now: morning + 86_400_000 })
      expect((await edit(admin)).ok).toBe(false)
      expect(
        (
          await admin.removeScheduledSession({
            actorEmail: 'admin@integration.test',
            organizationId,
            courseId,
            sessionId,
          })
        ).ok,
      ).toBe(false)
      expect(
        (
          await admin.removePlanningCourse({
            actorEmail: 'admin@integration.test',
            organizationId,
            courseId,
          })
        ).ok,
      ).toBe(false)
      expect(await persisted()).toMatchObject({
        version: 1,
        attendanceFrozen: true,
        startsAt: '09:00',
      })
    })

    it('reopens after cancellation persists but the directory update fails', async () => {
      const entered = deferred()
      const release = deferred()
      const statuses: number[] = []
      const delayedFetch: typeof fetch = async (input, init) => {
        if (
          init?.method === 'PUT' &&
          String(input).endsWith(`/teacher-sessions/${sessionId}`)
        ) {
          entered.resolve()
          await release.promise
          const response = await fetch(input, { ...init, signal: undefined })
          statuses.push(response.status)
          return response
        }
        return fetch(input, init)
      }
      const opening = open(client({ sqliteFetch: delayedFetch }))
      try {
        await entered.promise
        expect(await persisted()).toMatchObject({
          version: 1,
          attendanceFrozen: true,
        })
        expect(
          (
            await edit(
              client({ now: morning + 86_400_000, failDirectorySave: true }),
            )
          ).ok,
        ).toBe(false)
        expect(await persisted()).toMatchObject({
          version: 1,
          attendanceFrozen: true,
        })
        expect((await open(client())).ok).toBe(true)
      } finally {
        release.resolve()
      }
      expect((await opening).ok).toBe(false)
      expect(statuses).toContain(409)
      expect((await sqliteSession()).status).toBe(200)
      expect(await persisted()).toMatchObject({
        version: 2,
        attendanceFrozen: true,
      })
    })

    it('keeps the reservation if SQLite cannot confirm cancellation, then recovers', async () => {
      const failedWrites: typeof fetch = async (input, init) => {
        if (
          init?.method === 'PUT' &&
          String(input).endsWith(`/teacher-sessions/${sessionId}`)
        )
          throw new Error('unavailable')
        return fetch(input, init)
      }
      expect((await open(client({ sqliteFetch: failedWrites }))).ok).toBe(false)
      const unavailableCancellation: typeof fetch = async (input, init) => {
        if (String(input).endsWith('/cancel-opening'))
          throw new Error('unavailable')
        return fetch(input, init)
      }
      expect(
        (
          await edit(
            client({
              sqliteFetch: unavailableCancellation,
              now: morning + 86_400_000,
            }),
          )
        ).ok,
      ).toBe(false)
      expect(await persisted()).toMatchObject({
        version: 1,
        attendanceFrozen: true,
      })
      expect((await edit(client({ now: morning + 86_400_000 }))).ok).toBe(true)
      expect(await persisted()).toMatchObject({
        version: 2,
        attendanceFrozen: false,
        startsAt: '11:00',
      })
    })
  },
)
