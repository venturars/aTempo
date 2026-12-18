import { INestApplication, Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
  AppError,
  type AdminDirectoryState,
  type AdminDirectoryStore,
  createSdk,
  err,
  ok,
} from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import { configuredWebOrigin } from '../src/shared/cookies'
import {
  auth0AccessToken,
  auth0Config,
  auth0JwksResponse,
  auth0JwksUrl,
  withInvalidSignature,
} from './support/auth0-token'

const org = {
  id: '497f515e-7359-423a-bacb-d06037b8c2bd',
  name: 'Academia Norte',
  taxId: 'B87654321',
}
const foreignOrg = {
  id: '497f515e-7359-423a-bacb-d06037b8c2be',
  name: 'Academia Sur',
  taxId: 'A12345678',
}
const adminEmail = 'admin@atempo.test'
const foreignAdminEmail = 'foreign-admin@atempo.test'
const student = {
  email: 'alumna@atempo.test',
  first_name: 'Ada',
  last_name: 'López',
  identification_document: '11223344C',
  role: 'student',
}
const teacher = {
  email: 'profesora@atempo.test',
  first_name: 'Lucía',
  last_name: 'García',
  identification_document: '87654321B',
  role: 'teacher',
}
const kid = 'invitations-e2e'
const peoplePath = `/organizations/${org.id}/people`
const redeemPath = '/auth/invitations/redeem'
const startsAt = Date.parse('2026-12-16T17:00:00.000Z')
const expiresAt = Date.parse('2026-12-18T17:00:00.000Z')
const invitationToken = (number: number) =>
  Buffer.alloc(32, number).toString('base64url')

function accessToken(email: string, verified = true): string {
  return auth0AccessToken(kid, {
    sub: `auth0|${email}`,
    email,
    email_verified: verified,
  })
}

function authorization(email: string, verified = true): string {
  return `Bearer ${accessToken(email, verified)}`
}

function administrator(
  id: string,
  organizationId: string,
  email: string,
  identificationDocument: string,
): AdminDirectoryState['people'][number] {
  return {
    id,
    organizationId,
    email,
    identificationDocument,
    firstName: 'Eva',
    lastName: 'Martín',
    birthDate: null,
    phone: null,
    invitationStatus: 'active',
    roles: ['organization_admin'],
  }
}

function upsertRows<Row extends { id: string }>(
  current: Row[],
  upserts: Row[] = [],
): Row[] {
  const rows = new Map(current.map((row) => [row.id, row]))
  for (const row of upserts) rows.set(row.id, row)
  return [...rows.values()]
}

function makeDirectory() {
  let revision = 0
  let failWrites = false
  let now = startsAt
  let issued = 0
  let state: AdminDirectoryState = {
    version: 2,
    organizations: [org, foreignOrg],
    people: [
      administrator(
        '497f515e-7359-423a-bacb-d06037b8c2bf',
        org.id,
        adminEmail,
        '12345678A',
      ),
      administrator(
        '497f515e-7359-423a-bacb-d06037b8c2c0',
        foreignOrg.id,
        foreignAdminEmail,
        '22334455D',
      ),
    ],
    courses: [],
    enrollments: [],
    planningCourses: [],
    sessions: [],
  }
  const adminState: AdminDirectoryStore = {
    read: async () => ok({ revision, state }),
    save: async (patch) => {
      if (failWrites)
        return err(new AppError('PERSISTENCE', 'Directorio no disponible.'))
      if (patch.revision !== revision) return ok(false)
      const changes = patch.changes.upserts
      state = {
        ...state,
        people: upsertRows(state.people, changes?.people),
        planningCourses: upsertRows(
          state.planningCourses,
          changes?.planningCourses,
        ),
      }
      revision++
      return ok(true)
    },
  }

  return {
    sdk: createSdk({
      adminState,
      invitationClock: () => now,
      invitationTokenGenerator: () => invitationToken(++issued),
      readPostgresApiUrl: () => 'http://api-postgresql.test',
      fetch: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: 'ok' }),
      }),
    }),
    revision: () => revision,
    setTime: (time: number) => (now = time),
    failWrites: () => (failWrites = true),
  }
}

describe('Invitaciones de personas (HTTP)', () => {
  let directory: ReturnType<typeof makeDirectory>
  let app: INestApplication<App> | undefined
  let fetchMock: jest.SpyInstance<
    ReturnType<typeof fetch>,
    Parameters<typeof fetch>
  >
  let previousEnv: NodeJS.ProcessEnv

  beforeEach(async () => {
    previousEnv = { ...process.env }
    Object.assign(process.env, auth0Config)
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) => {
        if (input === auth0JwksUrl) return auth0JwksResponse(kid)
        throw new Error('Petición inesperada al proveedor de identidad.')
      })

    directory = makeDirectory()
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ATEMPO_SDK)
      .useValue(directory.sdk)
      .compile()
    app = module.createNestApplication<INestApplication<App>>()
    configureApp(app)
    await app.init()
  })

  afterEach(async () => {
    await app?.close()
    app = undefined
    fetchMock?.mockRestore()
    process.env = previousEnv
  })

  function api() {
    if (!app) throw new Error('El router de pruebas no ha arrancado.')
    return request(app.getHttpServer())
  }

  function issue(person = student) {
    return api()
      .post(peoplePath)
      .set('Authorization', authorization(adminEmail))
      .send(person)
  }

  function redeem(email = student.email, token = invitationToken(1)) {
    return api()
      .post(redeemPath)
      .set('Authorization', authorization(email))
      .send({ token })
  }

  function session(email: string) {
    return api().get('/auth/me').set('Authorization', authorization(email))
  }

  function unverifiedSession(email: string) {
    return api()
      .get('/auth/me')
      .set('Authorization', authorization(email, false))
  }

  function studentSchedule() {
    return api()
      .get('/students/me/next-scheduled-session?time_zone=UTC')
      .set('Authorization', authorization(student.email))
  }

  it('exige el correo confirmado con cookie y no consume el enlace si falta o difiere', async () => {
    await issue().expect(201)
    const cookie = `atempo_access=${accessToken(student.email)}`
    const webRedeem = (body: object) =>
      api()
        .post(redeemPath)
        .set('Origin', configuredWebOrigin())
        .set('Cookie', cookie)
        .send(body)

    await webRedeem({ token: invitationToken(1) })
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe('VALIDATION'))
    await webRedeem({
      token: invitationToken(1),
      expected_email: teacher.email,
    })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('WEB_SESSION_CHANGED'))
    expect(directory.revision()).toBe(1)
    await webRedeem({
      token: invitationToken(1),
      expected_email: student.email,
    }).expect(200)
    expect(directory.revision()).toBe(2)
  })

  it('no consume la invitación si la cuenta confirmada cambió', async () => {
    await issue().expect(201)
    await api()
      .post(redeemPath)
      .set('Authorization', authorization(student.email))
      .send({ token: invitationToken(1), expected_email: 'other@example.test' })
      .expect(409)
    await redeem().expect(200)
  })

  it('deniega asistencia y avisos compartidos antes y después del canje', async () => {
    await issue().expect(201)
    for (const active of [false, true]) {
      if (active) await redeem().expect(200)
      await api()
        .get('/sessions?date=2026-12-16')
        .set('Authorization', authorization(student.email))
        .expect(403)
      const notices = await api()
        .get('/students/me/notices')
        .set('Cookie', `atempo_access=${accessToken(student.email)}`)
        .expect(active ? 200 : 403)
      if (active) expect(notices.body).toEqual([])
      await api()
        .post('/students/me/notices')
        .set('Authorization', authorization(student.email))
        .send({
          id: '497f515e-7359-423a-bacb-d06037b8c2bd',
          kind: 'absence',
          date: '2026-12-17',
        })
        .expect(403)
    }
  })

  it('conserva la sesión anterior si falla el login de invitación', async () => {
    fetchMock.mockImplementation(async (input) => {
      if (String(input).endsWith('/oauth/token')) {
        return Response.json({ error: 'invalid_grant' }, { status: 403 })
      }
      throw new Error('No debe revocarse la sesión anterior.')
    })
    const response = await api()
      .post('/auth/invitations/login')
      .set('Origin', configuredWebOrigin())
      .set('Cookie', 'atempo_refresh=previous-refresh')
      .send({
        email: student.email,
        password: 'bad-password',
        token: invitationToken(1),
      })
      .expect(401)
    expect(response.headers['set-cookie']).toBeUndefined()
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).endsWith('/oauth/revoke'),
      ),
    ).toBe(false)
  })

  it.each([
    ['expired invitation', student.email, true, true],
    ['different invitee', teacher.email, true, false],
    ['unverified identity', student.email, false, false],
  ])(
    'does not replace the previous cookies for %s',
    async (_label, email, verified, expired) => {
      await issue().expect(201)
      if (expired) directory.setTime(expiresAt)
      fetchMock.mockImplementation(async (input) => {
        if (input === auth0JwksUrl) return auth0JwksResponse(kid)
        if (String(input).endsWith('/oauth/token')) {
          return Response.json({
            access_token: accessToken(email, verified),
            refresh_token: 'new-refresh',
          })
        }
        throw new Error('Unexpected identity provider request')
      })
      const response = await api()
        .post('/auth/invitations/login')
        .set('Origin', configuredWebOrigin())
        .set(
          'Cookie',
          `atempo_access=${accessToken(adminEmail)}; atempo_refresh=previous-refresh`,
        )
        .send({
          email,
          password: 'test-password-123',
          token: invitationToken(1),
        })
      expect(response.status).toBeGreaterThanOrEqual(400)
      expect(response.headers['set-cookie']).toBeUndefined()
      expect(directory.revision()).toBe(1)
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).endsWith('/oauth/revoke'),
        ),
      ).toBe(false)
    },
  )

  it('admite login sin refresh y elimina la cookie de renovación anterior', async () => {
    await issue().expect(201)
    fetchMock.mockImplementation(async (input) => {
      if (input === auth0JwksUrl) return auth0JwksResponse(kid)
      if (String(input).endsWith('/oauth/token'))
        return Response.json({ access_token: accessToken(student.email) })
      if (String(input).endsWith('/oauth/revoke')) return Response.json({})
      throw new Error('Petición inesperada al proveedor.')
    })
    const response = await api()
      .post('/auth/invitations/login')
      .set('Origin', configuredWebOrigin())
      .set('Cookie', 'atempo_refresh=previous-refresh')
      .send({
        email: student.email,
        password: 'test-password-123',
        token: invitationToken(1),
      })
      .expect(200)
    const cookies = response.headers['set-cookie'] as unknown as string[]
    expect(cookies).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^atempo_access=/),
        expect.stringMatching(/^atempo_refresh=;.*Expires=/i),
      ]),
    )
  })

  it('muestra la ficha pendiente y mantiene el mismo identificador al canjear por correo o cookie', async () => {
    const { body: pendingStudent } = await issue().expect(201)
    const { body: pendingTeacher } = await issue(teacher).expect(201)
    const issued = [
      { pending: pendingStudent, input: student },
      { pending: pendingTeacher, input: teacher },
    ]
    for (const { pending, input } of issued) {
      expect(pending).toEqual({
        id: expect.any(String),
        organization_id: org.id,
        first_name: input.first_name,
        last_name: input.last_name,
        identification_document: input.identification_document,
        email: input.email,
        birth_date: null,
        phone: null,
        roles: [input.role],
        invitation_status: 'pending',
      })
      await unverifiedSession(input.email).expect(200, {
        email: input.email,
        person: null,
      })
    }

    const { body: people } = await api()
      .get(peoplePath)
      .set('Authorization', authorization(adminEmail))
      .expect(200)
    expect(people).toEqual(
      expect.arrayContaining(issued.map(({ pending }) => pending)),
    )
    await studentSchedule().expect(403)
    const studentResult = { ...pendingStudent, invitation_status: 'active' }
    const teacherResult = { ...pendingTeacher, invitation_status: 'active' }
    await redeem(student.email.toUpperCase())
      .expect('Cache-Control', 'no-store')
      .expect(200, studentResult)
    const teacherResponse = await api()
      .post(redeemPath)
      .set('Cookie', `atempo_access=${accessToken(teacher.email)}`)
      .set('Origin', configuredWebOrigin())
      .send({ token: invitationToken(2), expected_email: teacher.email })
      .expect('Cache-Control', 'no-store')
      .expect(200, teacherResult)
    expect(teacherResponse.headers['set-cookie']).toBeUndefined()
    await session(student.email).expect(200, {
      email: student.email,
      person: studentResult,
    })
    await session(teacher.email).expect(200, {
      email: teacher.email,
      person: teacherResult,
    })

    const { body: activePeople } = await api()
      .get(peoplePath)
      .set('Authorization', authorization(adminEmail))
      .expect(200)
    expect(activePeople).toEqual(
      expect.arrayContaining([studentResult, teacherResult]),
    )

    await studentSchedule().expect(200, { session: null, open_sessions: [] })
    expect(directory.revision()).toBe(4)
    const course = {
      name: 'Inglés B1',
      teacher_id: teacherResult.id,
      student_ids: [studentResult.id],
    }
    await api()
      .get(`/organizations/${org.id}/courses?view=planning`)
      .set('Authorization', authorization(adminEmail))
      .expect(200, [])
    const { body: plannedCourse } = await api()
      .post(`/organizations/${org.id}/courses?view=planning`)
      .set('Authorization', authorization(adminEmail))
      .send(course)
      .expect(201)
    expect(plannedCourse).toMatchObject({ ...course, organization_id: org.id })
    await api()
      .post(`/organizations/${foreignOrg.id}/courses?view=planning`)
      .set('Authorization', authorization(foreignAdminEmail))
      .send(course)
      .expect(400)
  })

  it('crea el acceso de Auth0 sin emitir sesión ni cambiar la ficha pendiente', async () => {
    await issue(teacher).expect(201)
    const signupUrl = `https://${auth0Config.AUTH0_DOMAIN}/dbconnections/signup`
    fetchMock.mockImplementation(async (input) => {
      if (input === signupUrl) return Response.json({ _id: 'teacher-invited' })
      throw new Error('Petición inesperada al proveedor de identidad.')
    })
    const credentials = { email: teacher.email, password: 'test-password-123' }
    const registration = '/auth/invitations/register'
    await api()
      .post(registration)
      .set('Origin', 'https://otro.example.test')
      .send(credentials)
      .expect(403)
    for (const origin of [undefined, configuredWebOrigin()]) {
      const signup = api().post(registration)
      if (origin) signup.set('Origin', origin)
      const response = await signup.send(credentials).expect(201)
      expect(response.text).toBe('')
      expect(response.headers['set-cookie']).toBeUndefined()
    }
    expect(
      fetchMock.mock.calls.filter(([url]) => url === signupUrl),
    ).toHaveLength(2)
    expect(directory.revision()).toBe(1)
  })

  it.each([student, teacher, { ...teacher, email: 'ada.lopez@clase.test' }])(
    'abre una sesión web de canje y resuelve el perfil $role de $email después de activar',
    async (invitee) => {
      const { body: pending } = await issue(invitee).expect(201)
      const origin = configuredWebOrigin()
      const logIn = '/auth/invitations/login'
      const credentials = {
        email: invitee.email,
        password: 'test-password-123',
        token: invitationToken(1),
      }
      const tokenEndpoint = `https://${auth0Config.AUTH0_DOMAIN}/oauth/token`
      fetchMock.mockImplementation(async (input) => {
        if (input === auth0JwksUrl) return auth0JwksResponse(kid)
        if (input === tokenEndpoint) {
          return Response.json({
            access_token: accessToken(invitee.email),
            refresh_token: 'fake-invitation-refresh',
          })
        }
        throw new Error('Petición inesperada al proveedor de identidad.')
      })
      await api().post(logIn).send(credentials).expect(403)
      await api()
        .post(logIn)
        .set('Origin', 'https://otro.example.test')
        .send(credentials)
        .expect(403)
      const response = await api()
        .post(logIn)
        .set('Origin', origin)
        .send(credentials)
        .expect('Cache-Control', 'no-store')
        .expect(200)
      const cookieHeaders = response.headers[
        'set-cookie'
      ] as unknown as string[]
      expect(cookieHeaders).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^atempo_access=.+HttpOnly/i),
          expect.stringMatching(/^atempo_refresh=.+HttpOnly/i),
        ]),
      )
      expect(cookieHeaders.join(';')).not.toMatch(
        /organization_admin|profile%22%3A%22admin/,
      )
      const cookie = cookieHeaders
        .map((header) => header.split(';')[0])
        .join('; ')
      const active = { ...pending, invitation_status: 'active' }
      expect(response.body).toEqual(active)
      await api().get('/auth/me').set('Cookie', cookie).expect(200, {
        email: invitee.email,
        profile: invitee.role,
        person: active,
      })
      await api()
        .post('/auth/login')
        .set('Origin', origin)
        .send(credentials)
        .expect(200, {
          email: invitee.email,
          profile: invitee.role,
          person: active,
        })
      await session(invitee.email).expect(200, {
        email: invitee.email,
        person: active,
      })
      const checkIn = api()
        .post('/auth/check-in-session')
        .set('Origin', origin)
        .set('Cookie', cookie)
      if (invitee.role === 'student') {
        await checkIn.expect(200, {
          email: invitee.email,
          profile: 'student',
          person: null,
        })
      } else {
        await checkIn.expect(403).expect(({ body }) => {
          expect(body.code).toBe('CHECK_IN_STUDENT_REQUIRED')
        })
      }
    },
  )

  it('rechaza la emisión por correo sin verificar, por otro rol y en otra organización', async () => {
    await api()
      .post(peoplePath)
      .set('Authorization', authorization(adminEmail, false))
      .send(student)
      .expect(403)
      .expect(({ body }) => expect(body.code).toBe('FORBIDDEN'))
    await api()
      .post(peoplePath)
      .set('Authorization', authorization(foreignAdminEmail))
      .send(student)
      .expect(403)
      .expect(({ body }) => expect(body.code).toBe('FORBIDDEN'))
    await issue().expect(201)
    await redeem().expect(200)
    await api()
      .post(peoplePath)
      .set('Authorization', authorization(student.email))
      .send(teacher)
      .expect(403)
      .expect(({ body }) => expect(body.code).toBe('FORBIDDEN'))
    expect(directory.revision()).toBe(2)
  })

  it('normaliza el correo de la invitación antes de validar y comprobar duplicados', async () => {
    await issue({ ...student, email: ` ${student.email.toUpperCase()} ` })
      .expect(201)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          email: student.email,
          invitation_status: 'pending',
        })
      })
    await issue({ ...teacher, email: student.email })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('CONFLICT'))
    expect(directory.revision()).toBe(1)
  })

  it('rechaza una dirección de otra organización sin identificarla ni crear una ficha', async () => {
    const response = await issue({
      ...student,
      email: foreignAdminEmail,
    }).expect(409)
    expect(response.body).toMatchObject({ code: 'CONFLICT' })
    expect(response.text).not.toContain(foreignOrg.id)
    expect(response.text).not.toContain(foreignOrg.name)
    expect(directory.revision()).toBe(0)
    const { body: people } = await api()
      .get(peoplePath)
      .set('Authorization', authorization(adminEmail))
      .expect(200)
    expect(people).toHaveLength(1)
  })

  it('rechaza autoservicio sin sesión, firma inválida, otro correo, correo sin verificar y cookie sin origen permitido', async () => {
    await issue().expect(201)
    const tokenBody = { token: invitationToken(1) }
    const recipientToken = accessToken(student.email)
    const attempts: {
      headers: Record<string, string>
      status: number
      code: string
    }[] = [
      { headers: {}, status: 401, code: 'UNAUTHENTICATED' },
      {
        headers: {
          Authorization: `Bearer ${withInvalidSignature(recipientToken)}`,
        },
        status: 401,
        code: 'INVALID_TOKEN',
      },
      {
        headers: { Authorization: authorization(teacher.email) },
        status: 403,
        code: 'FORBIDDEN',
      },
      {
        headers: { Authorization: authorization(student.email, false) },
        status: 403,
        code: 'FORBIDDEN',
      },
      {
        headers: { Cookie: `atempo_access=${recipientToken}` },
        status: 403,
        code: 'WEB_ORIGIN_NOT_ALLOWED',
      },
      {
        headers: {
          Cookie: `atempo_access=${recipientToken}`,
          Origin: 'https://other.example.test',
        },
        status: 403,
        code: 'WEB_ORIGIN_NOT_ALLOWED',
      },
    ]
    for (const { headers, status, code } of attempts) {
      await api()
        .post(redeemPath)
        .set(headers)
        .send(tokenBody)
        .expect(status)
        .expect(({ body }) => expect(body.code).toBe(code))
    }
    expect(directory.revision()).toBe(1)
    await unverifiedSession(student.email).expect(200, {
      email: student.email,
      person: null,
    })
    await redeem().expect(200)
  })

  it('accepts mixed-case Bearer schemes for redemption', async () => {
    await issue().expect(201)
    const token = accessToken(student.email)
    await api()
      .post(redeemPath)
      .set('Authorization', `bEaReR ${token}`)
      .send({ token: invitationToken(1) })
      .expect(200)
    await api()
      .get('/auth/me')
      .set('Authorization', `bEaReR ${token}`)
      .expect(200)
  })

  it('returns a neutral identity for an unverified cookie without granting admin permissions', async () => {
    const cookie = `atempo_access=${accessToken(adminEmail, false)}`
    await api()
      .get('/auth/me')
      .set('Cookie', cookie)
      .expect(200, { email: adminEmail, person: null })
    await api()
      .get('/auth/me')
      .set('Authorization', authorization(adminEmail, false))
      .expect(200, { email: adminEmail, person: null })
    await api().get(peoplePath).set('Cookie', cookie).expect(403)
    await api()
      .post('/auth/check-in-session')
      .set('Cookie', cookie)
      .set('Origin', configuredWebOrigin())
      .expect(403)
    await api()
      .get('/auth/me')
      .set('Cookie', `atempo_access=${accessToken(adminEmail)}`)
      .expect(200)
      .expect(({ body }) => expect(body.profile).toBe('admin'))
  })

  it('activates a persistent demo-address student on verified login and invalidates the link', async () => {
    const email = 'ada.lopez@clase.test'
    await issue({ ...student, email }).expect(201)
    const cookie = `atempo_access=${accessToken(email)}`
    await api()
      .get('/auth/me')
      .set('Cookie', cookie)
      .expect(200)
      .expect(({ body }) => expect(body.profile).toBe('student'))
    await redeem(email).expect(404)
    await api()
      .post('/auth/check-in-session')
      .set('Cookie', cookie)
      .set('Origin', configuredWebOrigin())
      .expect(200)
  })

  it('activates a pending demo address on refresh and rejects the unused link', async () => {
    const email = 'ada.lopez@clase.test'
    const renewedAccess = accessToken(email)
    fetchMock.mockImplementation(async (input) => {
      if (input === auth0JwksUrl) return auth0JwksResponse(kid)
      if (String(input).endsWith('/oauth/token')) {
        return new Response(
          JSON.stringify({
            access_token: renewedAccess,
            refresh_token: 'rotated',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      throw new Error('Petición inesperada al proveedor de identidad.')
    })
    await issue({ ...student, email }).expect(201)
    const refresh = () =>
      api()
        .post('/auth/refresh')
        .set('Origin', configuredWebOrigin())
        .set('Cookie', 'atempo_refresh=valid-refresh')
        .send({})

    const active = await refresh().expect(200)
    await redeem(email).expect(404)
    const identityCookie = (
      active.headers['set-cookie'] as unknown as string[]
    ).find((cookie) => cookie.startsWith('atempo_identity='))
    expect(identityCookie).toBeDefined()
    expect(decodeURIComponent(identityCookie ?? '')).toContain(
      '"profile":"student"',
    )
  })

  it('rechaza un formulario y conserva la invitación para un canje en JSON', async () => {
    const { body: pending } = await issue().expect(201)
    await api()
      .post(redeemPath)
      .set('Authorization', authorization(student.email))
      .type('form')
      .send({ token: invitationToken(1) })
      .expect(415)
      .expect(({ body }) => expect(body.code).toBe('UNSUPPORTED_MEDIA_TYPE'))
    expect(directory.revision()).toBe(1)

    await redeem()
      .set('Content-Type', 'application/json; charset=utf-8')
      .expect(200, { ...pending, invitation_status: 'active' })
    expect(directory.revision()).toBe(2)
  })

  it('no devuelve ni registra el contenido de un JSON de canje mal formado', async () => {
    const marker = 'synthetic-invitation-secret'
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation()
    try {
      const response = await api()
        .post(`${redeemPath}?source=test`)
        .set('Authorization', authorization(student.email))
        .set('Content-Type', 'application/json')
        .send(`{"token":"${marker}", invalid}`)
        .expect(400)

      expect(response.body).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        code: 'VALIDATION',
        message: 'La petición debe contener un token de invitación válido.',
      })
      expect(response.text).not.toContain(marker)
      expect(JSON.stringify(logError.mock.calls)).not.toContain(marker)
      expect(directory.revision()).toBe(0)
    } finally {
      logError.mockRestore()
    }
  })

  it('conserva el tratamiento de JSON mal formado en otras rutas', async () => {
    const response = await api()
      .post(peoplePath)
      .set('Content-Type', 'application/json')
      .send('{invalid}')
      .expect(400)

    expect(response.body).not.toHaveProperty('code', 'VALIDATION')
    expect(directory.revision()).toBe(0)
  })

  it.each([
    {
      label: 'token incompleto',
      payload: { token: 'short' },
      status: 400,
      code: 'VALIDATION',
    },
    {
      label: 'propósitos aportados por el cliente',
      payload: {
        token: invitationToken(1),
        email: student.email,
        role: 'teacher',
        organizationId: foreignOrg.id,
      },
      status: 400,
      code: 'VALIDATION',
    },
    {
      label: 'token desconocido',
      payload: { token: invitationToken(12) },
      status: 404,
      code: 'NOT_FOUND',
    },
  ])(
    'rechaza $label sin modificar la ficha',
    async ({ payload, status, code }) => {
      await issue().expect(201)
      await api()
        .post(redeemPath)
        .set('Authorization', authorization(student.email))
        .send(payload)
        .expect(status)
        .expect(({ body }) => expect(body.code).toBe(code))
      expect(directory.revision()).toBe(1)
      await redeem().expect(200)
    },
  )

  it('caduca justo al vencimiento y devuelve un conflicto sin escribir', async () => {
    await issue().expect(201)
    directory.setTime(expiresAt)
    await redeem()
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('INVITATION_EXPIRED'))
    expect(directory.revision()).toBe(1)
    await unverifiedSession(student.email).expect(200, {
      email: student.email,
      person: null,
    })
  })

  it('permite un solo canje simultáneo y rechaza el uso posterior del mismo enlace', async () => {
    await issue().expect(201)
    const responses = await Promise.all([redeem(), redeem()])
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409])
    const rejected = responses.find(({ status }) => status === 409)
    expect(rejected?.body).toMatchObject({ code: 'INVITATION_ALREADY_USED' })
    await redeem()
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('INVITATION_ALREADY_USED'))
    expect(directory.revision()).toBe(2)
  })

  it('no confirma una emisión ni activa una ficha ante un fallo de escritura', async () => {
    await issue().expect(201)
    directory.failWrites()
    await issue(teacher)
      .expect(503)
      .expect(({ body }) => expect(body.code).toBe('POSTGRES_API_UNAVAILABLE'))
    await redeem()
      .expect(503)
      .expect(({ body }) => expect(body.code).toBe('POSTGRES_API_UNAVAILABLE'))
    expect(directory.revision()).toBe(1)
    await session(student.email)
      .expect(503)
      .expect(({ body }) => expect(body.code).toBe('POSTGRES_API_UNAVAILABLE'))
    expect(directory.revision()).toBe(1)
  })

  it('activa la ficha con invitación sin canjear al entrar con correo verificado y anula el enlace', async () => {
    const { body: pending } = await issue().expect(201)
    await session(student.email).expect(200, {
      email: student.email,
      person: { ...pending, invitation_status: 'active' },
    })
    await redeem().expect(404)
    await session(student.email).expect(200, {
      email: student.email,
      person: { ...pending, invitation_status: 'active' },
    })
  })

  it('conserva el enlace al editar un dato personal y la edición no puede activar la ficha', async () => {
    const { body: person } = await issue().expect(201)
    const { body: edited } = await api()
      .patch(`/people/${person.id}`)
      .set('Authorization', authorization(adminEmail))
      .send({ first_name: 'Adela', invitation_status: 'active' })
      .expect(200)
    expect(edited).toEqual({ ...person, first_name: 'Adela' })
    await unverifiedSession(student.email).expect(200, {
      email: student.email,
      person: null,
    })
    await redeem().expect(200, { ...edited, invitation_status: 'active' })
  })

  it('revoca el enlace anterior al cambiar el correo de la ficha', async () => {
    const { body: person } = await issue().expect(201)
    const email = 'updated@atempo.test'
    const { body: edited } = await api()
      .patch(`/people/${person.id}`)
      .set('Authorization', authorization(adminEmail))
      .send({ email })
      .expect(200)
    expect(edited).toEqual({ ...person, email })
    await redeem(email)
      .expect(404)
      .expect(({ body }) => expect(body.code).toBe('NOT_FOUND'))
    expect(directory.revision()).toBe(2)
  })
})
