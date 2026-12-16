import { type INestApplication, Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
  type AdminDirectoryState,
  type AdminDirectoryStore,
  createSdk,
  ok,
} from 'atempo-sdk'
import request from 'supertest'
import type { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'
import {
  INVITATION_MAILER,
  type InvitationMailer,
} from '../src/person/invitation-mailer'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import {
  auth0AccessToken,
  auth0Config,
  auth0JwksResponse,
  auth0JwksUrl,
} from './support/auth0-token'
import {
  type SmtpMessage,
  startInvitationSmtpCapture,
} from './support/invitation-smtp-capture'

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
const kid = 'invitation-mail-e2e'
const webOrigin = 'https://invitaciones.atempo.test'
const peoplePath = `/organizations/${org.id}/people`
const redeemPath = '/auth/invitations/redeem'

function authorization(email = adminEmail, verified = true): string {
  const token = auth0AccessToken(kid, {
    sub: `auth0|${email}`,
    email,
    email_verified: verified,
  })
  return `Bearer ${token}`
}

function administrator(
  id: string,
  organizationId: string,
  email: string,
  document: string,
): AdminDirectoryState['people'][number] {
  return {
    id,
    organizationId,
    email,
    identificationDocument: document,
    firstName: 'Eva',
    lastName: 'Martín',
    birthDate: null,
    phone: null,
    invitationStatus: 'active',
    roles: ['organization_admin'],
  }
}

function makeDirectory() {
  let now = Date.now()
  let revision = 0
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
      if (patch.revision !== revision) return ok(false)
      const people = new Map(state.people.map((person) => [person.id, person]))
      for (const person of patch.changes.upserts?.people ?? [])
        people.set(person.id, person)
      state = { ...state, people: [...people.values()] }
      revision++
      return ok(true)
    },
  }
  return {
    sdk: createSdk({
      adminState,
      invitationClock: () => now,
      readPostgresApiUrl: () => 'http://api-postgresql.test',
      fetch: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: 'ok' }),
      }),
    }),
    setTime: (time: number) => {
      now = time
    },
    invitation: (email: string) =>
      state.people.find((person) => person.email === email)?.invitation,
  }
}

function activationToken(message: SmtpMessage): string {
  const readable = message.source.replace(/=\r?\n/g, '').replace(/=3D/gi, '=')
  const link = /^https?:\/\/[^\s]+$/m.exec(readable)?.[0]
  if (!link) throw new Error('El mensaje capturado carece de enlace.')
  const url = new URL(link)
  expect(url.origin).toBe(webOrigin)
  expect(url.pathname).toBe('/')
  expect(url.search).toBe('')
  expect(url.hash).toMatch(/^#invite=[A-Za-z0-9_-]{43}$/)
  return url.hash.slice('#invite='.length)
}

function expectPrivateFieldsAbsent(
  text: string,
  token: string,
  digest: string,
  attempt: string,
) {
  expect(text).not.toContain(token)
  expect(text).not.toContain(digest)
  expect(text).not.toContain('/#invite=')
  expect(text).not.toContain(attempt)
}

function deferred<Value>() {
  let resolve!: (value: Value) => void
  const promise = new Promise<Value>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('Envío de invitaciones HTTP', () => {
  let app: INestApplication<App> | undefined
  let directory: ReturnType<typeof makeDirectory>
  let capture:
    Awaited<ReturnType<typeof startInvitationSmtpCapture>> | undefined
  let priorEnv: NodeJS.ProcessEnv

  beforeEach(() => {
    priorEnv = { ...process.env }
    Object.assign(process.env, auth0Config, {
      ATEMPO_WEB_ORIGIN: webOrigin,
      ATEMPO_PERSISTENCE: 'development',
    })
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (input === auth0JwksUrl) return auth0JwksResponse(kid)
      throw new Error(
        'Petición inesperada al proveedor de identidad de prueba.',
      )
    })
    directory = makeDirectory()
  })

  afterEach(async () => {
    await app?.close()
    await capture?.close()
    app = undefined
    capture = undefined
    jest.restoreAllMocks()
    process.env = priorEnv
  })

  async function startRouter(mailer?: InvitationMailer) {
    const builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ATEMPO_SDK)
      .useValue(directory.sdk)
    if (mailer) builder.overrideProvider(INVITATION_MAILER).useValue(mailer)
    const module = await builder.compile()
    app = module.createNestApplication<INestApplication<App>>()
    configureApp(app)
    await app.listen(0, '127.0.0.1')
  }

  async function startCapture() {
    const localCapture = await startInvitationSmtpCapture()
    capture = localCapture
    Object.assign(process.env, {
      ATEMPO_INVITATION_SMTP_HOST: '127.0.0.1',
      ATEMPO_INVITATION_SMTP_PORT: String(localCapture.port),
      ATEMPO_INVITATION_SMTP_SECURITY: 'local',
      ATEMPO_INVITATION_SMTP_FROM: 'invitaciones@atempo.test',
      ATEMPO_INVITATION_SMTP_USER: '',
      ATEMPO_INVITATION_SMTP_PASSWORD: '',
    })
    await startRouter()
    return localCapture
  }

  function api() {
    if (!app) throw new Error('El router de pruebas no ha arrancado.')
    return request(app.getHttpServer())
  }

  function issue(person = student, actor = authorization()) {
    return api().post(peoplePath).set('Authorization', actor).send(person)
  }

  function retry(id: string, actor = authorization(), path = peoplePath) {
    return api()
      .post(`${path}/${id}/invitation/retry`)
      .set('Authorization', actor)
  }

  function redeem(email: string, token: string) {
    return api()
      .post(redeemPath)
      .set('Authorization', authorization(email))
      .send({ token })
  }

  it('envía y canjea un enlace distinto por destinatario sin publicar datos privados', async () => {
    const smtp = await startCapture()
    const loggers = [
      jest.spyOn(Logger.prototype, 'error').mockImplementation(),
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(),
      jest.spyOn(Logger.prototype, 'log').mockImplementation(),
      jest.spyOn(Logger.prototype, 'debug').mockImplementation(),
      jest.spyOn(Logger.prototype, 'verbose').mockImplementation(),
    ]
    const sent = [
      await issue(student)
        .set('Origin', 'https://otro.atempo.test')
        .expect(201),
      await issue(teacher).expect(201),
    ]
    const { body: listed } = await api()
      .get(peoplePath)
      .set('Authorization', authorization())
      .expect(200)
    expect(smtp.messages).toHaveLength(2)
    const tokens = smtp.messages.map(activationToken)
    expect(tokens[0]).not.toBe(tokens[1])
    for (const [index, person] of [student, teacher].entries()) {
      expect(smtp.messages[index]).toMatchObject({
        recipients: [person.email],
        accepted: true,
      })
      expect(smtp.messages[index].source).toContain('48 horas')
      expect(sent[index].body).toMatchObject({
        email: person.email,
        roles: [person.role],
        invitation_status: 'pending',
        invitation_delivery_status: 'sent',
      })
      expect(listed).toContainEqual(sent[index].body)
      const invitation = directory.invitation(person.email)
      if (!invitation?.delivery) throw new Error('Falta el intento persistido.')
      const serialized = JSON.stringify([
        sent[index].body,
        listed,
        loggers.map((logger) => logger.mock.calls),
      ])
      expectPrivateFieldsAbsent(
        serialized,
        tokens[index],
        invitation.tokenDigest,
        invitation.delivery.attemptId,
      )
      const activated = await redeem(person.email, tokens[index]).expect(200)
      expect(activated.body).toMatchObject({
        id: (sent[index].body as { id: string }).id,
        organization_id: org.id,
        email: person.email,
        roles: [person.role],
        invitation_status: 'active',
      })
      expect(activated.body).not.toHaveProperty('invitation_delivery_status')
      await redeem(person.email, tokens[index])
        .expect(409)
        .expect(({ body }) => expect(body.code).toBe('INVITATION_ALREADY_USED'))
    }
  })

  it('mantiene la ficha tras el rechazo de DATA y revoca el enlace anterior al reintentar', async () => {
    const smtp = await startCapture()
    smtp.rejectNextMessage()
    const first = await issue().expect(201)
    expect(first.body).toMatchObject({
      invitation_status: 'pending',
      invitation_delivery_status: 'failed',
    })
    const { body: listed } = await api()
      .get(peoplePath)
      .set('Authorization', authorization())
      .expect(200)
    expect(listed).toContainEqual(first.body)
    const id = (first.body as { id: string }).id
    const second = await retry(id).expect(200)
    expect(second.body).toEqual({
      ...first.body,
      invitation_delivery_status: 'sent',
    })
    expect(
      smtp.messages.map((message) => [message.recipients, message.accepted]),
    ).toEqual([
      [[student.email], false],
      [[student.email], true],
    ])
    const [oldToken, newToken] = smtp.messages.map(activationToken)
    expect(newToken).not.toBe(oldToken)
    await retry(id).expect(409)
    await redeem(student.email, oldToken).expect(404)
    const activated = await redeem(student.email, newToken).expect(200)
    expect(activated.body).toMatchObject({ id, invitation_status: 'active' })
    expect(activated.body).not.toHaveProperty('invitation_delivery_status')
    await retry(id).expect(409)
    expect(smtp.messages).toHaveLength(2)
  })

  it('renueva por SMTP un enlace enviado justo al caducar sin duplicar la ficha', async () => {
    const smtp = await startCapture()
    const first = await issue().expect(201)
    const id = (first.body as { id: string }).id
    const oldToken = activationToken(smtp.messages[0])
    const deadline = Date.parse(directory.invitation(student.email)!.expiresAt)
    expect(first.body).toMatchObject({
      invitation_delivery_status: 'sent',
      invitation_expired: false,
    })

    directory.setTime(deadline - 1)
    await retry(id).expect(409)
    expect(smtp.messages).toHaveLength(1)

    directory.setTime(deadline)
    const listed = await api()
      .get(peoplePath)
      .set('Authorization', authorization())
      .expect(200)
    expect(listed.body).toContainEqual({
      ...first.body,
      invitation_expired: true,
    })
    await redeem(student.email, oldToken)
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('INVITATION_EXPIRED'))

    const renewed = await retry(id).expect(200)
    expect(renewed.body).toEqual(first.body)
    expect(
      smtp.messages.map(({ recipients, accepted }) => [recipients, accepted]),
    ).toEqual([
      [[student.email], true],
      [[student.email], true],
    ])
    const newToken = activationToken(smtp.messages[1])
    expect(newToken).not.toBe(oldToken)
    await redeem(student.email, oldToken).expect(404)
    const activated = await redeem(student.email, newToken).expect(200)
    expect(activated.body).toMatchObject({
      id,
      organization_id: org.id,
      roles: ['student'],
      invitation_status: 'active',
    })
    expect(activated.body).not.toHaveProperty('invitation_expired')
    expect(activated.body).not.toHaveProperty('invitation_delivery_status')
  })

  it('reserva un único envío concurrente y solo lo confirma al resolver el proveedor', async () => {
    const started = deferred<void>()
    const acceptance = deferred<boolean>()
    const send = jest
      .fn<
        ReturnType<InvitationMailer['send']>,
        Parameters<InvitationMailer['send']>
      >()
      .mockResolvedValueOnce(false)
      .mockImplementationOnce(() => {
        started.resolve()
        return acceptance.promise
      })
    await startRouter({ send })
    const { body } = await issue().expect(201)
    const id = (body as { id: string }).id
    const pending = retry(id).then((response) => response)
    try {
      await Promise.race([
        started.promise,
        pending.then(() => {
          throw new Error('El reintento terminó antes de reservar el envío.')
        }),
      ])
      const { body: people } = await api()
        .get(peoplePath)
        .set('Authorization', authorization())
        .expect(200)
      expect(people).toContainEqual({
        ...body,
        invitation_delivery_status: 'sending',
      })
      await retry(id).expect(409)
      expect(send).toHaveBeenCalledTimes(2)
    } finally {
      acceptance.resolve(true)
    }
    const result = await pending
    expect(result.status).toBe(200)
    expect(result.body).toEqual({ ...body, invitation_delivery_status: 'sent' })
  })

  it('impide emitir o reenviar fuera del ámbito y omite la organización de un correo ocupado', async () => {
    const smtp = await startCapture()
    await api().post(peoplePath).send(student).expect(401)
    await issue(student, authorization(adminEmail, false)).expect(403)
    await issue(student, authorization(foreignAdminEmail)).expect(403)
    const conflict = await issue({
      ...student,
      email: foreignAdminEmail,
    }).expect(409)
    expect(conflict.text).not.toContain(foreignOrg.id)
    expect(conflict.text).not.toContain(foreignOrg.name)
    expect(smtp.messages).toHaveLength(0)

    smtp.rejectNextMessage()
    const { body } = await issue().expect(201)
    const id = (body as { id: string }).id
    await retry(id, authorization(adminEmail, false)).expect(403)
    await retry(id, authorization(foreignAdminEmail)).expect(403)
    const foreign = await retry(
      id,
      authorization(foreignAdminEmail),
      `/organizations/${foreignOrg.id}/people`,
    ).expect(404)
    const missing = await retry(
      '6ad73152-be9e-4e8d-a535-45dfce89e304',
      authorization(foreignAdminEmail),
      `/organizations/${foreignOrg.id}/people`,
    ).expect(404)
    expect(foreign.body).toEqual(missing.body)
    expect(smtp.messages).toHaveLength(1)
  })
})
