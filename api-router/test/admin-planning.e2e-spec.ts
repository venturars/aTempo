import { randomUUID } from 'node:crypto'
import { INestApplication, UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
  type AdminDirectoryRevision,
  type AdminDirectoryStore,
  createPostgresAdminDirectoryStore,
  createSdk,
} from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import {
  IdentityProvider,
  type VerifiedIdentity,
} from '../src/auth/identity-provider'
import { configureApp } from '../src/configure-app'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import { createTestTeacherSessionRepository } from './support/teacher-session-repository'

const adminEmail = 'admin@atempo.test'
const teacherEmail = 'teacher@atempo.test'
const studentEmail = 'student@atempo.test'
const foreignAdminEmail = 'foreign-admin@atempo.test'
const postgresApi = 'http://api-postgresql:3001'
const serviceToken = 'database-transport-test'

const organizationBody = {
  name: 'Academia',
  tax_id: 'B87654321',
  first_name: 'Eva',
  last_name: 'Martín',
  identification_document: '12345678A',
  email: adminEmail,
}

const schedule = { starts_at: '09:00', ends_at: '10:00', room: 'Aula 1' }

function credentials(email = adminEmail) {
  return {
    Cookie: `atempo_access=${email}`,
    Origin: 'http://localhost:5191',
  }
}

async function verifyAccessToken(
  token: string,
): Promise<VerifiedIdentity> {
  if (token === 'unverified-admin-token')
    return { email: adminEmail, emailVerified: false }
  if (
    [adminEmail, teacherEmail, studentEmail, foreignAdminEmail].includes(token)
  )
    return { email: token, emailVerified: true }
  throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
}

// Modela el contrato HTTP de la API de persistencia. El acceso a PostgreSQL
// y la actualización condicional se prueban contra la base en api-postgresql.
type DirectoryPatch = Parameters<AdminDirectoryStore['save']>[0]

function mergeRows<Row>(
  current: Row[] = [],
  upserts: Row[] = [],
  deletes: readonly string[] = [],
  key: (row: NoInfer<Row>) => string,
): Row[] {
  const rows = new Map(current.map((row) => [key(row), row]))
  for (const id of deletes) rows.delete(id)
  for (const row of upserts) rows.set(key(row), row)
  return [...rows.values()]
}

function byId(row: { id: string }): string {
  return row.id
}

function makeSharedStorage() {
  let committed: AdminDirectoryRevision = { revision: 0, state: null }
  let healthFailure = false
  let writeFailure = false
  let loseWriteResponse = false
  let beforeNextSave: (() => Promise<void>) | undefined
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (input === `${postgresApi}/health`)
      return healthFailure
        ? new Response(null, { status: 503 })
        : Response.json({ status: 'ok' })

    const stateUrl = `${postgresApi}/internal/admin-directory-state`
    expect(new Headers(init?.headers).get('authorization')).toBe(
      `Bearer ${serviceToken}`,
    )
    if ((init?.method ?? 'GET') === 'GET') {
      expect(input).toBe(`${stateUrl}?format=2`)
      return Response.json(committed)
    }

    expect(input).toBe(stateUrl)
    expect(init?.method).toBe('PATCH')
    if (writeFailure) return new Response(null, { status: 503 })

    const saved = JSON.parse(String(init?.body)) as DirectoryPatch
    const nextSave = beforeNextSave
    beforeNextSave = undefined
    await nextSave?.()
    if (committed.revision !== saved.revision)
      return new Response(null, { status: 409 })

    const current = committed.state
    const { upserts, deletes, deleteByParent, sessionBatch } = saved.changes
    const batch = sessionBatch
      ? sessionBatch.sessions.map(({ id, date }) => ({
          id,
          date,
          courseId: sessionBatch.courseId,
          organizationId: sessionBatch.organizationId,
          startsAt: sessionBatch.startsAt,
          endsAt: sessionBatch.endsAt,
          room: sessionBatch.room,
          version: sessionBatch.version,
        }))
      : []
    const planningCourses = current?.planningCourses.map((course) => {
      const studentIds = course.studentIds.filter(
        (id) =>
          !deleteByParent?.planningStudents?.some(
            ({ organizationId, personId }) =>
              course.organizationId === organizationId && id === personId,
          ),
      )
      return studentIds.length === course.studentIds.length
        ? course
        : { ...course, studentIds, version: course.version + 1 }
    })
    committed = {
      revision: saved.revision + 1,
      state: {
        version: 2,
        organizations: mergeRows(
          current?.organizations,
          upserts?.organizations,
          deletes?.organizations,
          byId,
        ),
        people: mergeRows(
          current?.people,
          upserts?.people,
          deletes?.people,
          byId,
        ),
        courses: current?.courses ?? [],
        enrollments: current?.enrollments ?? [],
        planningCourses: mergeRows(
          planningCourses,
          upserts?.planningCourses,
          deletes?.planningCourses,
          byId,
        ),
        sessions: mergeRows(
          current?.sessions.filter(
            (session) =>
              !deleteByParent?.sessionsByCourse?.includes(session.courseId),
          ),
          [...(upserts?.sessions ?? []), ...batch],
          deletes?.sessions,
          byId,
        ),
        planningCourseReceipts: mergeRows(
          current?.planningCourseReceipts,
          upserts?.planningCourseReceipts,
          [],
          ({ organizationId, actorId, key }) =>
            JSON.stringify([organizationId, actorId, key]),
        ),
      },
    }
    if (loseWriteResponse) {
      loseWriteResponse = false
      throw new Error('Respuesta perdida después de confirmar')
    }
    return new Response(null, { status: 204 })
  }
  return {
    fetch,
    failHealth: () => (healthFailure = true),
    failWrites: () => (writeFailure = true),
    loseNextResponse: () => (loseWriteResponse = true),
    useLegacySession: (id: string) => {
      const state = committed.state
      const session = state?.sessions.find((entry) => entry.id === id)
      if (!state || !session)
        throw new Error('No existe la sesión que se quiere sembrar.')
      const index = state.sessions.indexOf(session)
      const legacy = { ...session }
      delete legacy.version
      state.sessions[index] = legacy
    },
    onNextSave: (callback: () => Promise<void>) => {
      beforeNextSave = callback
    },
  }
}

describe('Planificación de cursos y sesiones (HTTP)', () => {
  const apps: INestApplication<App>[] = []
  let storage: ReturnType<typeof makeSharedStorage>
  let app: INestApplication<App>
  let organizationId: string
  let teacherId: string
  let studentId: string
  let coursesPath: string

  async function startApp() {
    const adminState = createPostgresAdminDirectoryStore({
      readApiUrl: () => postgresApi,
      readToken: () => serviceToken,
      fetch: storage.fetch,
    })
    const sdk = createSdk({
      adminState,
      teacherSessionRepository: createTestTeacherSessionRepository(),
      readPostgresApiUrl: () => postgresApi,
      fetch: storage.fetch,
    })
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ATEMPO_SDK)
      .useValue(sdk)
      .overrideProvider(IdentityProvider)
      .useValue({ verifyAccessToken })
      .compile()
    const instance =
      moduleFixture.createNestApplication<INestApplication<App>>()
    configureApp(instance)
    apps.push(instance)
    await instance.init()
    return instance
  }

  async function createCourse(name = 'Inglés B1', studentIds = [studentId]) {
    const fields = { name, teacher_id: teacherId, student_ids: studentIds }
    const { body } = await request(app.getHttpServer())
      .post(`${coursesPath}?view=planning`)
      .set(credentials())
      .send(fields)
      .expect(201)
    return {
      ...fields,
      id: (body as { id: string }).id,
      organization_id: organizationId,
      version: 1,
    }
  }

  beforeEach(async () => {
    storage = makeSharedStorage()
    app = await startApp()
    const { body } = await request(app.getHttpServer())
      .post('/organizations')
      .set(credentials())
      .send(organizationBody)
      .expect(201)
    organizationId = (body as { organization: { id: string } }).organization.id
    coursesPath = `/organizations/${organizationId}/courses`

    const directory = `/organizations/${organizationId}/people`
    const teacher = await request(app.getHttpServer())
      .post(directory)
      .set(credentials())
      .send({
        first_name: 'Juan',
        last_name: 'Martín',
        identification_document: '22222222B',
        email: teacherEmail,
        role: 'teacher',
      })
      .expect(201)
    teacherId = (teacher.body as { id: string }).id

    const student = await request(app.getHttpServer())
      .post(directory)
      .set(credentials())
      .send({
        first_name: 'Ada',
        last_name: 'López',
        identification_document: '11223344C',
        email: studentEmail,
        role: 'student',
      })
      .expect(201)
    studentId = (student.body as { id: string }).id
  })

  afterEach(async () => {
    while (apps.length > 0) await apps.pop()?.close()
  })

  it.each([
    ['Authorization', 'Bearer unverified-admin-token'],
    ['Cookie', 'atempo_access=unverified-admin-token'],
  ])(
    'deniega directorio y planificación al administrador sin correo verificado por %s',
    async (header, value) => {
      const api = request(app.getHttpServer())
      const course = await createCourse()
      const paths = [
        `/organizations/${organizationId}/people`,
        `${coursesPath}?view=planning`,
        `${coursesPath}/${course.id}/sessions`,
      ]

      for (const path of paths) {
        await api
          .get(path)
          .set(header, value)
          .expect(403)
          .expect(({ body }) => expect(body.code).toBe('FORBIDDEN'))
      }
    },
  )

  it('conserva docentes y matrículas concurrentes con un PATCH parcial de planificación', async () => {
    const api = request(app.getHttpServer())
    const listPath = `${coursesPath}?view=planning`
    const { body: additionalTeacher } = await api
      .post(`/organizations/${organizationId}/people`)
      .set(credentials())
      .send({
        first_name: 'Eva',
        last_name: 'Castro',
        identification_document: '33333333C',
        email: 'additional-teacher@atempo.test',
        role: 'teacher',
      })
      .expect(201)
    const fields = {
      name: 'Inglés B1',
      teacher_id: teacherId,
      teacher_ids: [teacherId, (additionalTeacher as { id: string }).id],
      student_ids: [],
    }
    const { body } = await api
      .post(listPath)
      .set(credentials())
      .send(fields)
      .expect(201)
    const { id } = body as { id: string }
    const path = `${coursesPath}/${id}?view=planning`
    const enrolled = {
      ...fields,
      id,
      organization_id: organizationId,
      student_ids: [studentId],
      version: 2,
    }
    await api
      .patch(path)
      .set(credentials())
      .send({ version: 1, student_ids: [studentId] })
      .expect(200, enrolled)
    await api
      .patch(path)
      .set(credentials())
      .send({ version: 1, name: 'Inglés B2' })
      .expect(409)
    await api.get(path).set(credentials()).expect(200, enrolled)
    const renamed = { ...enrolled, name: 'Inglés B2', version: 3 }
    await api
      .patch(path)
      .set(credentials())
      .send({ version: 2, name: renamed.name })
      .expect(200, renamed)

    const restarted = request((await startApp()).getHttpServer())
    await restarted.get(listPath).set(credentials()).expect(200, [renamed])
    const updated = { ...renamed, student_ids: [], version: 4 }
    await restarted
      .patch(path)
      .set(credentials())
      .send({ version: 3, student_ids: [] })
      .expect(200, updated)
    await restarted.get(path).set(credentials()).expect(200, updated)
  })

  it('conserva la identidad del administrador al editar su propia ficha', async () => {
    const api = request(app.getHttpServer())
    const { body: people } = await api
      .get(`/organizations/${organizationId}/people`)
      .set(credentials())
      .expect(200)
    const admin = (people as { id: string; email: string }[]).find(
      (person) => person.email === adminEmail,
    )!
    const path = `/people/${admin.id}`
    const bearer = { Authorization: `Bearer ${adminEmail}` }

    await api
      .patch(path)
      .set(bearer)
      .send({ email: foreignAdminEmail, first_name: 'Otra' })
      .expect(403)
    await api.get(path).set(bearer).expect(200, admin)
    await api
      .patch(path)
      .set(bearer)
      .send({ email: adminEmail.toUpperCase(), first_name: 'Elena' })
      .expect(200, { ...admin, first_name: 'Elena' })
  })

  it('devuelve el contrato 503 si la autenticación no puede leer el directorio', async () => {
    storage.failHealth()

    await request(app.getHttpServer())
      .get(`/organizations/${organizationId}`)
      .set('Authorization', `Bearer ${adminEmail}`)
      .expect(503, {
        statusCode: 503,
        error: 'Service Unavailable',
        code: 'POSTGRES_API_UNAVAILABLE',
        message: 'El directorio no está disponible en este momento.',
      })
  })

  it('recupera directorio, cursos y calendario al crear una instancia nueva del router', async () => {
    const course = await createCourse()
    const coursePath = `${coursesPath}/${course.id}`
    const sessionsPath = `${coursePath}/sessions`
    const original = {
      ...schedule,
      date: '2026-03-29',
      organization_id: organizationId,
      course_id: course.id,
      version: 1,
    }
    const single = await request(app.getHttpServer())
      .post(sessionsPath)
      .set(credentials())
      .send({ date: original.date, ...schedule })
      .expect(201)
    expect(single.body).toEqual({ ...original, id: expect.any(String) })

    const batch = await request(app.getHttpServer())
      .post(`${sessionsPath}/batch`)
      .set(credentials())
      .send({
        ...schedule,
        dates: [original.date, '2026-04-05', '2026-04-12'],
      })
      .expect(201)
    expect(batch.body).toEqual({
      sessions: [
        { ...original, date: '2026-04-05', id: expect.any(String) },
        { ...original, date: '2026-04-12', id: expect.any(String) },
      ],
      candidate_count: 3,
      skipped_count: 1,
    })
    const [april5, april12] = (batch.body as { sessions: { id: string }[] })
      .sessions
    const edited = await request(app.getHttpServer())
      .patch(`${sessionsPath}/${april5.id}`)
      .set(credentials())
      .send({ ...schedule, date: '2026-04-06', room: 'Aula 2', version: 1 })
      .expect(200)
    expect(edited.body).toEqual({
      ...original,
      date: '2026-04-06',
      room: 'Aula 2',
      id: april5.id,
      version: 2,
    })
    await request(app.getHttpServer())
      .delete(`${sessionsPath}/${april12.id}`)
      .set(credentials())
      .expect(204)

    await app.close()
    apps.pop()
    app = await startApp()
    const router = request(app.getHttpServer())
    await router
      .get('/auth/me')
      .set('Authorization', `Bearer ${adminEmail}`)
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          email: adminEmail,
          person: {
            organization_id: organizationId,
            roles: ['organization_admin'],
          },
        }),
      )
    await router
      .get(`${coursesPath}?view=planning`)
      .set(credentials())
      .expect(200, [course])
    await router
      .get(sessionsPath)
      .set(credentials())
      .expect(200, [single.body, edited.body])

    const updated = {
      ...course,
      name: 'Inglés B2',
      student_ids: [],
      version: 2,
    }
    await router
      .patch(`${coursePath}?view=planning`)
      .set(credentials())
      .send({
        name: updated.name,
        teacher_id: teacherId,
        student_ids: [],
        version: course.version,
      })
      .expect(200, updated)
    await router
      .get(`${coursePath}?view=planning`)
      .set(credentials())
      .expect(200, updated)
    await router
      .delete(`${coursePath}?view=planning`)
      .set(credentials())
      .expect(204)
    await router
      .get(`${coursesPath}?view=planning`)
      .set(credentials())
      .expect(200, [])
    await router.get(sessionsPath).set(credentials()).expect(404)
    await router
      .get(`/organizations/${organizationId}/people`)
      .set(credentials())
      .expect(200)
      .expect(({ body }) =>
        expect(body).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: teacherId }),
            expect.objectContaining({ id: studentId }),
          ]),
        ),
      )
  })

  it('rechaza accesos ajenos y escrituras inválidas y conserva el último estado', async () => {
    const course = await createCourse()
    const coursePath = `${coursesPath}/${course.id}`
    const sessionsPath = `${coursePath}/sessions`
    const router = request(app.getHttpServer())
    await router.get(sessionsPath).expect(401)
    await router.get(sessionsPath).set(credentials('invalid')).expect(401)
    await router.get(sessionsPath).set(credentials(studentEmail)).expect(403)

    const foreign = await router
      .post('/organizations')
      .set(credentials(foreignAdminEmail))
      .send({
        ...organizationBody,
        tax_id: 'A12345678',
        identification_document: '11111111C',
        email: foreignAdminEmail,
      })
      .expect(201)
    await router
      .get(`${coursesPath}?view=planning`)
      .set(credentials(foreignAdminEmail))
      .expect(403)
    await router
      .patch(`${coursePath}?view=planning`)
      .set(credentials())
      .send({
        name: 'Otra asignación',
        teacher_id: (foreign.body as { person: { id: string } }).person.id,
        student_ids: [],
        version: course.version,
      })
      .expect(400)
    await router
      .patch(`${coursePath}?view=planning`)
      .set(credentials())
      .send({
        name: 'Roles invertidos',
        teacher_id: studentId,
        student_ids: [teacherId],
        version: course.version,
      })
      .expect(400)
    await router
      .post(`${sessionsPath}/batch`)
      .set(credentials())
      .send({ ...schedule, dates: ['2026-04-05', '2026-02-29'] })
      .expect(400)
    await router
      .post(`${sessionsPath}/batch`)
      .set(credentials())
      .send({ ...schedule, dates: Array<string>(367).fill('2026-04-05') })
      .expect(400)
    await router
      .get(`${coursePath}?view=planning`)
      .set(credentials())
      .expect(200, course)
    await router.get(sessionsPath).set(credentials()).expect(200, [])

    await router
      .delete(`/people/${teacherId}`)
      .set(credentials())
      .expect(400)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          code: 'VALIDATION',
          message: 'No se puede borrar a un profesor con cursos asignados.',
        }),
      )
    await router.delete(`/people/${studentId}`).set(credentials()).expect(204)
    await router
      .get(`${coursePath}?view=planning`)
      .set(credentials())
      .expect(200, { ...course, student_ids: [], version: 2 })
  })

  it('reintenta tras una confirmación concurrente y un fallo de escritura no se refleja', async () => {
    const course = await createCourse()
    const otherRouter = request((await startApp()).getHttpServer())
    const router = request(app.getHttpServer())
    const coursePath = `${coursesPath}/${course.id}`
    const sessionsPath = `${coursePath}/sessions`
    const session = { ...schedule, date: '2026-04-05' }
    storage.onNextSave(async () => {
      await otherRouter
        .post(sessionsPath)
        .set(credentials())
        .send(session)
        .expect(201)
    })
    const renamed = { ...course, name: 'Inglés B2', version: 2 }
    await router
      .patch(`${coursePath}?view=planning`)
      .set(credentials())
      .send({
        name: renamed.name,
        teacher_id: teacherId,
        student_ids: [studentId],
        version: course.version,
      })
      .expect(200, renamed)

    storage.failWrites()
    await router
      .post(sessionsPath)
      .set(credentials())
      .send({ ...schedule, date: '2026-04-12' })
      .expect(503)
      .expect(({ body }) => expect(body.code).toBe('POSTGRES_API_UNAVAILABLE'))
    await otherRouter
      .get(`${coursePath}?view=planning`)
      .set(credentials())
      .expect(200, renamed)
    await otherRouter
      .get(sessionsPath)
      .set(credentials())
      .expect(200)
      .expect(({ body }) =>
        expect(body).toEqual([
          {
            ...session,
            id: expect.any(String),
            course_id: course.id,
            organization_id: organizationId,
            version: 1,
          },
        ]),
      )
  })

  it('rechaza una ficha obsoleta al releer tras un conflicto de revisión', async () => {
    const course = await createCourse()
    const path = `${coursesPath}/${course.id}?view=planning`
    const first = request((await startApp()).getHttpServer())
    const second = request(app.getHttpServer())
    const originalFields = {
      name: course.name,
      teacher_id: teacherId,
      student_ids: [studentId],
    }
    for (const invalid of [undefined, 0, '1', 1.5]) {
      await second
        .patch(path)
        .set(credentials())
        .send({ ...originalFields, version: invalid })
        .expect(400)
    }
    const originalVersion = course.version
    await first.get(path).set(credentials()).expect(200, course)
    await second.get(path).set(credentials()).expect(200, course)

    const renamed = { ...course, name: 'Inglés B2', version: 2 }
    storage.onNextSave(async () => {
      await first
        .patch(path)
        .set(credentials())
        .send({
          ...originalFields,
          name: renamed.name,
          version: originalVersion,
        })
        .expect(200, renamed)
    })
    await second
      .patch(path)
      .set(credentials())
      .send({ ...originalFields, student_ids: [], version: originalVersion })
      .expect(409)
    await second.get(path).set(credentials()).expect(200, renamed)
  })

  it('conserva el aula confirmada cuando reaplica una edición de la misma sesión', async () => {
    const course = await createCourse()
    const sessionsPath = `${coursesPath}/${course.id}/sessions`
    const first = request((await startApp()).getHttpServer())
    const second = request(app.getHttpServer())
    const fields = { ...schedule, date: '2026-04-05' }
    const { body: original } = await first
      .post(sessionsPath)
      .set(credentials())
      .send(fields)
      .expect(201)
    const path = `${sessionsPath}/${original.id}`
    storage.useLegacySession(original.id as string)
    for (const router of [first, second])
      await router.get(sessionsPath).set(credentials()).expect(200, [original])
    for (const version of [undefined, 0, '1', 1.5, Number.MAX_SAFE_INTEGER + 1])
      await second
        .patch(path)
        .set(credentials())
        .send({ ...fields, version })
        .expect(400)

    const moved = { ...original, room: 'Aula 2', version: 2 }
    storage.onNextSave(async () => {
      await first
        .patch(path)
        .set(credentials())
        .send({ ...fields, room: moved.room, version: 1 })
        .expect(200, moved)
    })
    await second
      .patch(path)
      .set(credentials())
      .send({ ...fields, ends_at: '11:00', version: 1 })
      .expect(409)
      .expect(({ body }) =>
        expect(body.code).toBe('SCHEDULED_SESSION_VERSION_CONFLICT'),
      )
    await second.get(sessionsPath).set(credentials()).expect(200, [moved])
  })

  it('reintenta la edición de una sesión si solo cambió otra y conserva el conflicto de duplicado', async () => {
    const course = await createCourse()
    const sessionsPath = `${coursesPath}/${course.id}/sessions`
    const first = request(app.getHttpServer())
    const second = request((await startApp()).getHttpServer())
    const fields = { ...schedule, date: '2026-04-05' }
    const otherFields = { ...schedule, date: '2026-04-12' }
    const { body: session } = await first
      .post(sessionsPath)
      .set(credentials())
      .send(fields)
      .expect(201)
    const { body: otherSession } = await second
      .post(sessionsPath)
      .set(credentials())
      .send(otherFields)
      .expect(201)
    const path = `${sessionsPath}/${session.id}`
    const otherPath = `${sessionsPath}/${otherSession.id}`
    const moved = { ...session, room: 'Aula 2', version: 2 }
    const otherMoved = { ...otherSession, room: 'Aula 3', version: 2 }
    storage.onNextSave(async () => {
      await second
        .patch(otherPath)
        .set(credentials())
        .send({ ...otherFields, room: otherMoved.room, version: 1 })
        .expect(200, otherMoved)
    })
    await first
      .patch(path)
      .set(credentials())
      .send({ ...fields, room: moved.room, version: 1 })
      .expect(200, moved)
    await first
      .patch(path)
      .set(credentials())
      .send({ ...otherFields, version: 2 })
      .expect(409)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          code: 'CONFLICT',
          message: 'Ya existe una sesión con ese horario en el curso.',
        }),
      )
    await first
      .get(sessionsPath)
      .set(credentials())
      .expect(200, [moved, otherMoved])
  })

  it('reintenta la edición si la revisión cambió por otro curso', async () => {
    const course = await createCourse()
    const otherCourse = await createCourse('Francés A1')
    const path = `${coursesPath}/${course.id}?view=planning`
    const otherPath = `${coursesPath}/${otherCourse.id}?view=planning`
    const first = request(app.getHttpServer())
    const second = request((await startApp()).getHttpServer())
    const renamed = { ...course, name: 'Inglés B2', version: 2 }
    const otherRenamed = { ...otherCourse, name: 'Francés A2', version: 2 }
    const fields = {
      teacher_id: teacherId,
      student_ids: [studentId],
      version: 1,
    }
    storage.onNextSave(async () => {
      await second
        .patch(otherPath)
        .set(credentials())
        .send({ ...fields, name: otherRenamed.name })
        .expect(200, otherRenamed)
    })
    await first
      .patch(path)
      .set(credentials())
      .send({ ...fields, name: renamed.name })
      .expect(200, renamed)
    await first.get(otherPath).set(credentials()).expect(200, otherRenamed)
  })

  it('reconoce un alta cuya respuesta se perdió después de confirmarse', async () => {
    const path = `${coursesPath}?view=planning`
    const key = randomUUID()
    const body = {
      name: 'Inglés B1',
      teacher_id: teacherId,
      student_ids: [studentId],
    }
    const first = request(app.getHttpServer())
    await first
      .post(path)
      .set(credentials())
      .set('Idempotency-Key', 'no-es-un-uuid')
      .send(body)
      .expect(400)
    storage.loseNextResponse()
    await first
      .post(path)
      .set(credentials())
      .set('Idempotency-Key', key)
      .send(body)
      .expect(503)
    const confirmed = await first.get(path).set(credentials()).expect(200)
    expect(confirmed.body).toHaveLength(1)
    const course = (confirmed.body as { id: string }[])[0]!
    const coursePath = `${coursesPath}/${course.id}?view=planning`
    const renamed = {
      ...course,
      name: 'Inglés B2',
      student_ids: [],
      version: 2,
    }
    await first
      .patch(coursePath)
      .set(credentials())
      .send({ ...body, name: renamed.name, student_ids: [], version: 1 })
      .expect(200, renamed)
    await first.delete(`/people/${studentId}`).set(credentials()).expect(204)

    await app.close()
    apps.pop()
    app = await startApp()
    const restarted = request(app.getHttpServer())
    await restarted
      .post(path)
      .set(credentials())
      .set('Idempotency-Key', key.toUpperCase())
      .send({ ...body, name: '  Inglés B1  ' })
      .expect(201, renamed)
    await restarted
      .post(path)
      .set(credentials())
      .set('Idempotency-Key', key)
      .send({ ...body, name: 'Francés A1' })
      .expect(409)
    await restarted
      .post(path)
      .set(credentials(foreignAdminEmail))
      .set('Idempotency-Key', key)
      .send(body)
      .expect(403)
    await restarted.get(path).set(credentials()).expect(200, [renamed])
    await restarted.delete(coursePath).set(credentials()).expect(204)
    await restarted
      .post(path)
      .set(credentials())
      .set('Idempotency-Key', key)
      .send(body)
      .expect(409)
    await restarted.get(path).set(credentials()).expect(200, [])
  })

  it('resuelve dos altas concurrentes con la misma clave como una sola operación', async () => {
    const path = `${coursesPath}?view=planning`
    const key = randomUUID()
    const fields = {
      name: 'Inglés B1',
      teacher_id: teacherId,
      student_ids: [studentId],
    }
    const first = request(app.getHttpServer())
    const second = request((await startApp()).getHttpServer())
    let winner: unknown
    storage.onNextSave(async () => {
      const { body } = await second
        .post(path)
        .set(credentials())
        .set('Idempotency-Key', key)
        .send(fields)
        .expect(201)
      winner = body
    })
    const replay = await first
      .post(path)
      .set(credentials())
      .set('Idempotency-Key', key)
      .send(fields)
      .expect(201)
    expect(replay.body).toEqual(winner)
    await first.get(path).set(credentials()).expect(200, [replay.body])
    const deliberate = await second
      .post(path)
      .set(credentials())
      .set('Idempotency-Key', randomUUID())
      .send(fields)
      .expect(201)
    expect(deliberate.body.id).not.toBe(replay.body.id)
    await first
      .get(path)
      .set(credentials())
      .expect(200)
      .expect(({ body }) => expect(body).toHaveLength(2))
  })

  it('protege el rol de alumno hasta quitar la matrícula del curso', async () => {
    const course = await createCourse()
    const path = `${coursesPath}/${course.id}?view=planning`
    const personPath = `/people/${studentId}`
    const router = request(app.getHttpServer())
    await router
      .patch(personPath)
      .set(credentials())
      .send({ roles: [] })
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe('VALIDATION'))
    await router
      .get(personPath)
      .set(credentials())
      .expect(200)
      .expect(({ body }) => expect(body.roles).toEqual(['student']))
    await router.get(path).set(credentials()).expect(200, course)

    await router
      .patch(path)
      .set(credentials())
      .send({
        name: 'Inglés B2',
        teacher_id: teacherId,
        student_ids: [studentId],
        version: 1,
      })
      .expect(200, { ...course, name: 'Inglés B2', version: 2 })
    await router
      .patch(path)
      .set(credentials())
      .send({
        name: 'Inglés B2',
        teacher_id: teacherId,
        student_ids: [],
        version: 2,
      })
      .expect(200, {
        ...course,
        name: 'Inglés B2',
        student_ids: [],
        version: 3,
      })
    await router
      .patch(personPath)
      .set(credentials())
      .send({ roles: [] })
      .expect(200)
      .expect(({ body }) => expect(body.roles).toEqual([]))
  })

  it.each([true, false])(
    'mantiene una matrícula válida en carrera con la retirada del rol (gana matrícula: %s)',
    async (enrollmentWins) => {
      const course = await createCourse('Inglés B1', [])
      const path = `${coursesPath}/${course.id}?view=planning`
      const personPath = `/people/${studentId}`
      const first = request(app.getHttpServer())
      const second = request((await startApp()).getHttpServer())
      const enroll = (router: typeof first) =>
        router
          .patch(path)
          .set(credentials())
          .send({
            name: course.name,
            teacher_id: teacherId,
            student_ids: [studentId],
            version: 1,
          })
      const changeRole = (router: typeof first) =>
        router.patch(personPath).set(credentials()).send({ roles: [] })
      storage.onNextSave(async () => {
        await (enrollmentWins ? enroll(second) : changeRole(second)).expect(200)
      })
      await (enrollmentWins ? changeRole(first) : enroll(first))
        .expect(400)
        .expect(({ body }) => expect(body.code).toBe('VALIDATION'))
      await first
        .get(path)
        .set(credentials())
        .expect(
          200,
          enrollmentWins
            ? { ...course, student_ids: [studentId], version: 2 }
            : course,
        )
      await first
        .get(personPath)
        .set(credentials())
        .expect(200)
        .expect(({ body }) =>
          expect(body.roles).toEqual(enrollmentWins ? ['student'] : []),
        )
    },
  )
})
