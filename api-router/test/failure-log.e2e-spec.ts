import { INestApplication, Logger } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import { AppError, createSdk, err, type Sdk } from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'

const auth = { Authorization: 'Bearer test-token' }

// Datos que no pueden salir en el registro.
const databaseUrl = 'postgres://admin:s3creto@db.interna:5432/atempo'
const appErrorMessage = `No se pudo leer la organización de ${databaseUrl}`
const causeMessage = `connect ECONNREFUSED ${databaseUrl}`
const email = 'profesor@atempo.test'
const password = 'test-password'

function auth0Response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function unavailableBody(message: string) {
  return {
    statusCode: 503,
    error: 'Service Unavailable',
    code: 'POSTGRES_API_UNAVAILABLE',
    message,
  }
}

describe('Failure log (e2e)', () => {
  let app: INestApplication<App>
  let logged: jest.SpyInstance
  let originalEnvironment: NodeJS.ProcessEnv

  async function startApp(sdk: Sdk): Promise<void> {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ATEMPO_SDK)
      .useValue(sdk)
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
    logged = jest.spyOn(Logger.prototype, 'error').mockImplementation()
  }

  // La SDK cuyo getOrganization devuelve el AppError del escenario.
  async function startAppWithFailure(error: AppError): Promise<void> {
    const sdk = createSdk()
    sdk.getOrganization = async () => err(error)
    await startApp(sdk)
  }

  function getOrganization() {
    return request(app.getHttpServer())
      .get('/organizations/organization-1')
      .set(auth)
  }

  // Una sola línea de error, formada por textos: nunca el objeto del error.
  function loggedLine(): string {
    expect(logged).toHaveBeenCalledTimes(1)
    const parts: unknown[] = logged.mock.calls[0]
    for (const part of parts) {
      expect(['string', 'undefined']).toContain(typeof part)
    }
    return parts.join('\n')
  }

  beforeEach(() => {
    originalEnvironment = { ...process.env }
  })

  afterEach(async () => {
    await app.close()
    jest.restoreAllMocks()
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnvironment)) delete process.env[key]
    }
    Object.assign(process.env, originalEnvironment)
  })

  it('logs the AppError code, service and cause code on a PERSISTENCE 503', async () => {
    const cause = Object.assign(new Error(causeMessage), {
      code: 'ECONNREFUSED',
    })
    await startAppWithFailure(
      new AppError('PERSISTENCE', appErrorMessage, cause),
    )

    await getOrganization().expect(503).expect(unavailableBody(appErrorMessage))

    const line = loggedLine()
    expect(line).toContain('PERSISTENCE')
    expect(line).toContain('api-postgresql')
    expect(line).toContain('código ECONNREFUSED')
    expect(line).not.toContain(appErrorMessage)
    expect(line).not.toContain(causeMessage)
    expect(line).not.toContain(databaseUrl)
    expect(line).not.toContain('[object Object]')
  })

  it('logs the AppError code and service when afterAuth fails on login', async () => {
    Object.assign(process.env, {
      AUTH0_DOMAIN: 'tenant.example.test',
      AUTH0_CLIENT_ID: 'test-client-id',
      AUTH0_CLIENT_SECRET: 'test-client-secret',
      AUTH0_AUDIENCE: 'https://api.example.test',
      API_POSTGRESQL_URL: 'http://api-postgresql:3001',
    })
    jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/oauth/token')) {
        return auth0Response({ access_token: 'issued-token' })
      }
      if (url.includes('/health')) {
        return auth0Response({ status: 'error' }, 503)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })
    await startApp(createSdk())

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password })
      .expect(503)
      .expect({ code: 'POSTGRES_API_UNAVAILABLE' })

    const line = loggedLine()
    expect(line).toContain('PERSISTENCE')
    expect(line).toContain('api-postgresql')
    expect(line).not.toContain(email)
    expect(line).not.toContain(password)
    expect(line).not.toContain('issued-token')
  })

  it('logs sin código for a CONFIGURATION 503 without cause', async () => {
    await startAppWithFailure(new AppError('CONFIGURATION', appErrorMessage))

    await getOrganization().expect(503).expect(unavailableBody(appErrorMessage))

    const line = loggedLine()
    expect(line).toContain('CONFIGURATION')
    expect(line).toContain('api-postgresql')
    expect(line).toContain('sin código')
    expect(line).not.toContain(databaseUrl)
  })

  it('logs cierre inesperado for a connection closed without notice', async () => {
    const cause = new Error('Connection terminated unexpectedly')
    await startAppWithFailure(
      new AppError('PERSISTENCE', appErrorMessage, cause),
    )

    await getOrganization().expect(503)

    const line = loggedLine()
    expect(line).toContain('cierre inesperado')
    expect(line).not.toContain(cause.message)
  })

  it('logs an unexpected error by type and code without its message', async () => {
    const sdk = createSdk()
    sdk.getOrganization = async () => {
      throw Object.assign(new TypeError(causeMessage), { code: 'ECONNRESET' })
    }
    await startApp(sdk)

    await getOrganization().expect(500).expect({
      statusCode: 500,
      error: 'Internal Server Error',
      code: 'INTERNAL_ERROR',
      message: 'Error inesperado.',
    })

    const line = loggedLine()
    expect(line).toContain('TypeError')
    expect(line).toContain('código ECONNRESET')
    expect(line).toMatch(/^\s*at /m)
    expect(line).not.toContain(causeMessage)
    expect(line).not.toContain(databaseUrl)
  })

  it('does not log a NOT_FOUND 404', async () => {
    await startAppWithFailure(
      new AppError('NOT_FOUND', 'La organización no existe.'),
    )

    await getOrganization().expect(404)

    expect(logged).not.toHaveBeenCalled()
  })

  it('logs sin código when the cause is not an Error', async () => {
    const cause = { status: 'error', detail: databaseUrl }
    await startAppWithFailure(
      new AppError('PERSISTENCE', appErrorMessage, cause),
    )

    await getOrganization().expect(503)

    const line = loggedLine()
    expect(line).toContain('sin código')
    expect(line).not.toContain(databaseUrl)
    expect(line).not.toContain('[object Object]')
  })
})
