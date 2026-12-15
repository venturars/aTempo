import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'
import type { AddressInfo } from 'node:net'
import request from 'supertest'
import type { App } from 'supertest/types'

import { createApp } from '../src/create-app'

const deadlineMs = 10_000
const serviceToken = 'fixture-rustfs-deadline'
const binaryType = 'application/octet-stream'
const partialBody = 'synthetic partial object body'

describe('Justification storage deadlines (e2e)', () => {
  const s3 = createServer()
  let restoreEnv: () => void

  beforeAll(async () => {
    s3.listen(0, '127.0.0.1')
    await once(s3, 'listening')
    const { port } = s3.address() as AddressInfo
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      RUSTFS_ENDPOINT: '127.0.0.1',
      RUSTFS_PORT: String(port),
      RUSTFS_USE_SSL: 'false',
      RUSTFS_ACCESS_KEY: 'fixture-access',
      RUSTFS_SECRET_KEY: 'fixture-secret',
    })
    restoreEnv = () => env.restore()
  })

  afterAll(async () => {
    restoreEnv?.()
    const closed = once(s3, 'close')
    s3.close()
    s3.closeAllConnections()
    await closed
  })

  it.each([
    ['put', false],
    ['get', false],
    ['get', true],
  ] as const)(
    'returns a sanitized 503 and closes pending S3 work for %s (with partial body: %s)',
    async (method, sendPartialBody) => {
      const path = `/justifications/${randomUUID()}`
      const agent = request(
        createApp(undefined, { serviceToken }) as unknown as App,
      )
      const uploadBody = 'synthetic upload body'
      const log = jest
        .spyOn(console, 'error')
        .mockImplementation(() => undefined)
      const setTimeout = globalThis.setTimeout
      let expire: (() => void) | undefined
      const timer = jest
        .spyOn(globalThis, 'setTimeout')
        .mockImplementation((callback, delay, ...args) => {
          if (delay === deadlineMs) expire = () => callback(...args)
          return setTimeout(callback, delay, ...args)
        })

      const s3Request = once(s3, 'request') as Promise<
        [IncomingMessage, ServerResponse]
      >
      const call = agent[method](path)
        .set('Authorization', `Bearer ${serviceToken}`)
        .timeout({ deadline: 2_000 })
        .expect(503, { code: 'SERVICE_UNAVAILABLE' })
        .expect('Cache-Control', 'no-store')
      if (method === 'put')
        call.set('Content-Type', binaryType).send(Buffer.from(uploadBody))
      const reply = call.then(
        (response) => ({ response }),
        (error: unknown) => ({ error }),
      )

      try {
        const exchange = await Promise.race([s3Request, reply])
        if (!Array.isArray(exchange)) {
          if ('error' in exchange) throw exchange.error
          throw new Error('The API responded before reaching S3')
        }
        const [incoming, outgoing] = exchange
        incoming.resume()
        expect(incoming.method).toBe(method.toUpperCase())
        expect(incoming.url?.split('?')[0]).toBe(path)
        const closed = once(outgoing, 'close', {
          signal: AbortSignal.timeout(2_000),
        }).then(
          () => true,
          () => false,
        )
        if (sendPartialBody) {
          outgoing.writeHead(200, { 'Content-Type': binaryType })
          await new Promise<void>((resolve) =>
            outgoing.write(partialBody, () => resolve()),
          )
          await new Promise<void>((resolve) => setImmediate(resolve))
        }

        expect(expire).toBeDefined()
        expire?.()
        const result = await reply
        if ('error' in result) throw result.error
        expect(await closed).toBe(true)
        expect(outgoing.writableFinished).toBe(false)
        expect(result.response.headers).not.toHaveProperty(
          'content-disposition',
        )
        expect(log).toHaveBeenCalledTimes(1)
        const diagnostic = JSON.stringify({
          response: result.response.text,
          log: log.mock.calls,
        })
        for (const value of [
          partialBody,
          uploadBody,
          path,
          serviceToken,
          '127.0.0.1',
        ]) {
          expect(diagnostic).not.toContain(value)
        }

        s3.once('request', (_incoming, response) => {
          response.writeHead(200, {
            'Content-Type': 'text/plain',
            Connection: 'close',
          })
          response.end('independent object')
        })
        await agent
          .get(`/justifications/${randomUUID()}`)
          .set('Authorization', `Bearer ${serviceToken}`)
          .timeout({ deadline: 2_000 })
          .expect(200, 'independent object')
      } finally {
        call.abort()
        timer.mockRestore()
        log.mockRestore()
        s3.removeAllListeners('request')
        s3.closeAllConnections()
      }
    },
  )
})
