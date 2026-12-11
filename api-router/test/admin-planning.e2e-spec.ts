import { INestApplication, UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
  type AdminDirectoryRevision,
  createPostgresAdminDirectoryStore,
  createSdk,
} from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { IdentityProvider } from '../src/auth/identity-provider'
import { configureApp } from '../src/configure-app'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'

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

async function verifyAccessToken(token: string): Promise<{ email: string }> {
  if (
    [adminEmail, teacherEmail, studentEmail, foreignAdminEmail].includes(token)
  )
    return { email: token }
  throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
}

// Modela el contrato HTTP de la API de persistencia. El acceso a PostgreSQL
// y la actualización condicional se prueban contra la base en api-postgresql.
function makeSharedStorage() {
  let committed: AdminDirectoryRevision = { revision: 0, state: null }
  let writeFailure = false
  let beforeNextSave: (() => Promise<void>) | undefined
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (input === `${postgresApi}/health`)
      return Response.json({ status: 'ok' })

    expect(input).toBe(`${postgresApi}/internal/admin-directory-state`)
    expect(new Headers(init?.headers).get('authorization')).toBe(
      `Bearer ${serviceToken}`,
    )
    if (init?.method !== 'PUT') return Response.json(committed)
    if (writeFailure) return new Response(null, { status: 503 })

    const saved = JSON.parse(String(init.body)) as AdminDirectoryRevision
    const nextSave = beforeNextSave
    beforeNextSave = undefined
    await nextSave?.()
    if (committed.revision !== saved.revision)
      return new Response(null, { status: 409 })

    committed = { revision: saved.revision + 1, state: saved.state }
    return new Response(null, { status: 204 })
  }
  return {
    fetch,
    failWrites: () => (writeFailure = true),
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

  async function createCourse(name = 'Inglés B1') {
    const fields = { name, teacher_id: teacherId, student_ids: [studentId] }
    const { body } = await request(app.getHttpServer())
      .post(`${coursesPath}?view=planning`)
      .set(credentials())
      .send(fields)
      .expect(201)
    return {
      ...fields,
      id: (body as { id: string }).id,
      organization_id: organizationId,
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

  it('recupera directorio, cursos y calendario al crear una instancia nueva del router', async () => {
    const course = await createCourse()
    const coursePath = `${coursesPath}/${course.id}`
    const sessionsPath = `${coursePath}/sessions`
    const original = {
      ...schedule,
      date: '2026-03-29',
      organization_id: organizationId,
      course_id: course.id,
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
      .send({ ...schedule, date: '2026-04-06', room: 'Aula 2' })
      .expect(200)
    expect(edited.body).toEqual({
      ...original,
      date: '2026-04-06',
      room: 'Aula 2',
      id: april5.id,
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

    const updated = { ...course, name: 'Inglés B2', student_ids: [] }
    await router
      .patch(`${coursePath}?view=planning`)
      .set(credentials())
      .send({ name: updated.name, teacher_id: teacherId, student_ids: [] })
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
      })
      .expect(400)
    await router
      .patch(`${coursePath}?view=planning`)
      .set(credentials())
      .send({
        name: 'Roles invertidos',
        teacher_id: studentId,
        student_ids: [teacherId],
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
      .expect(200, { ...course, student_ids: [] })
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
    const renamed = { ...course, name: 'Inglés B2' }
    await router
      .patch(`${coursePath}?view=planning`)
      .set(credentials())
      .send({
        name: renamed.name,
        teacher_id: teacherId,
        student_ids: [studentId],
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
          },
        ]),
      )
  })
})
