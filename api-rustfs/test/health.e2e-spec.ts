import { ConfigurationError, PersistenceError } from '@atempo/errors'
import request from 'supertest'
import type { App } from 'supertest/types'

import { createApp } from '../src/create-app'
import type { StorageCheck } from '../src/health/storage-check'

function agentFor(checkStorage: StorageCheck, serviceToken?: string) {
  return request(createApp(checkStorage, { serviceToken }) as unknown as App)
}

describe('Health (e2e)', () => {
  let errorLog: string[]

  beforeEach(() => {
    errorLog = []
    jest.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errorLog.push(parts.map(String).join(' '))
    })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('GET /health returns ok when storage responds', () => {
    const checkStorage = jest.fn<Promise<void>, []>(async () => {})

    return agentFor(checkStorage)
      .get('/health')
      .expect(200)
      .expect({ status: 'ok' })
      .then(() => {
        expect(checkStorage).toHaveBeenCalledTimes(1)
        expect(errorLog).toEqual([])
      })
  })

  it('GET /health returns 503 and logs the error id', async () => {
    const storageError = new PersistenceError(
      'No se pudo consultar el bucket',
      {
        id: 'rustfs.unmapped',
        entity: 'rustfs',
      },
    )

    await agentFor(async () => {
      throw storageError
    })
      .get('/health')
      .expect(503)
      .expect({ status: 'error' })

    expect(errorLog).toHaveLength(1)
    expect(errorLog[0]).toContain('rustfs.unmapped')
  })

  it('GET /health returns 503 on configuration error', async () => {
    const configError = new ConfigurationError('Falta la variable', {
      id: 'rustfs.RUSTFS_PORT.invalid_env',
      entity: 'rustfs',
      field: 'RUSTFS_PORT',
    })

    await agentFor(async () => {
      throw configError
    })
      .get('/health')
      .expect(503)
      .expect({ status: 'error' })

    expect(errorLog).toHaveLength(1)
    expect(errorLog[0]).toContain('rustfs.RUSTFS_PORT.invalid_env')
  })

  it('GET /health keeps the error message out of body and log', async () => {
    const endpoint = 'http://rustfs.internal.example:9000'
    const credential = 'AKIASECRETKEY123'
    const storageError = new PersistenceError(
      `Fallo al conectar con ${endpoint} usando ${credential}`,
      {
        id: 'rustfs.unmapped',
        entity: 'rustfs',
        cause: new Error(`signature for ${endpoint} key ${credential}`),
      },
    )

    const response = await agentFor(async () => {
      throw storageError
    })
      .get('/health')
      .expect(503)

    expect(JSON.stringify(response.body)).not.toContain(endpoint)
    expect(JSON.stringify(response.body)).not.toContain(credential)
    const log = errorLog.join('\n')
    expect(log).not.toContain(endpoint)
    expect(log).not.toContain(credential)
    expect(log).toContain('rustfs.unmapped')
  })

  it('GET /health returns 503 when the check throws a non AtempoError', async () => {
    const bug = new TypeError('secreto interno de programacion')

    await agentFor(async () => {
      throw bug
    })
      .get('/health')
      .expect(503)
      .expect({ status: 'error' })

    expect(errorLog).toHaveLength(1)
    expect(errorLog[0]).toContain('TypeError')
    expect(errorLog.join('\n')).not.toContain('secreto interno')
  })

  it('GET /health ignores the query and headers of the request', async () => {
    const agent = agentFor(async () => {})

    await agent
      .get('/health')
      .query({ status: 'error' })
      .set('X-Status', 'error')
      .expect(200)
      .expect({ status: 'ok' })

    const failing = agentFor(async () => {
      throw new TypeError('fallo')
    })

    await failing
      .get('/health')
      .query({ status: 'ok' })
      .set('X-Status', 'ok')
      .expect(503)
      .expect({ status: 'error' })
  })

  it('GET /health stays accessible when the justification routes require authorization', async () => {
    await agentFor(async () => {}, 'fixture-rustfs-service')
      .get('/health')
      .expect(200, { status: 'ok' })

    await agentFor(async () => {
      throw new PersistenceError('fixture storage is unavailable', {
        id: 'rustfs.unmapped',
      })
    }, 'fixture-rustfs-service')
      .get('/health')
      .set('Authorization', 'Bearer invalid-fixture-token')
      .expect(503, { status: 'error' })
  })
})
