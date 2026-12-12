import { randomUUID } from 'node:crypto'
import {
  ConfigurationError,
  ConflictError,
  PersistenceError,
} from '@atempo/errors'
import request, { type Response } from 'supertest'
import type { App } from 'supertest/types'

import { createApp } from '../src/create-app'
import type { JustificationStorage } from '../src/justifications/justification-storage'

const documentId = 'c0ffee00-cafe-4000-8000-0123456789ab'
const path = `/justifications/${documentId}`
const uppercasePath = `/justifications/${documentId.toUpperCase()}`
const fixtureToken = 'fixture-rustfs-service'
const bearer = `Bearer ${fixtureToken}`
const pdfBytes = Buffer.concat([
  Buffer.from('%PDF-1.7\n'),
  Buffer.from([0x00, 0x7f, 0x80, 0xff]),
])
const pdfType = 'application/pdf; profile="synthetic fixture"'
const binaryType = 'application/octet-stream'
const maximumUploadBytes = 10 * 1024 * 1024

function storageDouble() {
  return {
    submitJustification: jest.fn<
      ReturnType<JustificationStorage['submitJustification']>,
      Parameters<JustificationStorage['submitJustification']>
    >(async () => undefined),
    retrieveJustification: jest.fn<
      ReturnType<JustificationStorage['retrieveJustification']>,
      Parameters<JustificationStorage['retrieveJustification']>
    >(async () => ({ justification: null })),
  }
}

function agentFor(
  storage: JustificationStorage,
  serviceToken: string | undefined,
) {
  return request(
    createApp(undefined, { storage, serviceToken }) as unknown as App,
  )
}

function parseBytes(
  incoming: Response,
  done: (error: Error | null, bytes?: Buffer) => void,
) {
  const chunks: Buffer[] = []
  incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
  incoming.on('end', () => done(null, Buffer.concat(chunks)))
  incoming.on('error', done)
}

describe('Justifications (e2e)', () => {
  let storage: ReturnType<typeof storageDouble>
  let agent: ReturnType<typeof agentFor>
  let errorLog: string[]

  beforeEach(() => {
    storage = storageDouble()
    agent = agentFor(storage, fixtureToken)
    errorLog = []
    jest.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errorLog.push(parts.map(String).join(' '))
    })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('creates a justification with the original bytes and MIME and a canonical location', async () => {
    await agent
      .put(uppercasePath)
      .set('Authorization', bearer)
      .set('Content-Type', pdfType)
      .set('Content-Encoding', 'identity')
      .send(pdfBytes)
      .expect(201)
      .expect('Location', path)
      .expect('Cache-Control', 'no-store')
      .expect('')

    expect(storage.submitJustification).toHaveBeenCalledTimes(1)
    expect(storage.submitJustification).toHaveBeenCalledWith({
      justification: {
        document_id: documentId,
        content_type: pdfType,
        body: pdfBytes,
      },
    })
    expect(storage.retrieveJustification).not.toHaveBeenCalled()
  })

  it.each([pdfType, binaryType])(
    'delivers existing bytes as an attachment with MIME %s',
    async (contentType) => {
      storage.retrieveJustification.mockResolvedValue({
        justification: {
          content_type: contentType,
          body: new Uint8Array(pdfBytes),
        },
      })

      const response = await agent
        .get(uppercasePath)
        .set('Authorization', bearer)
        .buffer(true)
        .parse(parseBytes)
        .expect(200)
        .expect('Content-Type', contentType)
        .expect('Cache-Control', 'no-store')
        .expect('Content-Disposition', 'attachment')
        .expect('X-Content-Type-Options', 'nosniff')

      expect(response.body).toEqual(pdfBytes)
      expect(storage.retrieveJustification).toHaveBeenCalledTimes(1)
      expect(storage.retrieveJustification).toHaveBeenCalledWith({
        id: documentId,
      })
      expect(storage.submitJustification).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['text/plain', Buffer.from([0x61, 0xf1, 0xe9, 0xff, 0x0a])],
    ['application/pdf;', pdfBytes],
    ['application/pdf; ; profile="a;b";', pdfBytes],
    [String.raw`application/pdf; profile="a\"b";`, pdfBytes],
  ] as const)(
    'round-trips the exact MIME and bytes for %s',
    async (contentType, body) => {
      const id = randomUUID()
      const objectPath = `/justifications/${id}`
      storage.submitJustification.mockImplementation(
        async ({ justification }) => {
          storage.retrieveJustification.mockResolvedValue({ justification })
        },
      )

      await agent
        .put(objectPath)
        .set('Authorization', bearer)
        .set('Content-Type', contentType)
        .send(body)
        .expect(201)
        .expect('Location', objectPath)
      expect(storage.submitJustification).toHaveBeenCalledWith({
        justification: { document_id: id, content_type: contentType, body },
      })

      const response = await agent
        .get(objectPath)
        .set('Authorization', bearer)
        .buffer(true)
        .parse(parseBytes)
        .expect(200)
        .expect('Content-Type', contentType)

      expect(response.body).toEqual(body)
      expect(storage.retrieveJustification).toHaveBeenCalledWith({ id })
    },
  )

  it('reports a duplicate when storage rejects another upload of the canonical key', async () => {
    const replacement = Buffer.from([0xff, 0x01])
    storage.submitJustification.mockRejectedValue(
      new ConflictError('fixture already exists', {
        id: 'justification.document_id.taken',
      }),
    )

    await agent
      .put(uppercasePath)
      .set('Authorization', bearer)
      .set('Content-Type', binaryType)
      .send(replacement)
      .expect(409, { code: 'JUSTIFICATION_ALREADY_EXISTS' })

    expect(storage.submitJustification).toHaveBeenCalledTimes(1)
    expect(storage.submitJustification).toHaveBeenCalledWith({
      justification: {
        document_id: documentId,
        content_type: binaryType,
        body: replacement,
      },
    })
    expect(storage.retrieveJustification).not.toHaveBeenCalled()
  })

  it('returns 404 when storage finds no object', async () => {
    await agent
      .get(path)
      .set('Authorization', bearer)
      .expect('Cache-Control', 'no-store')
      .expect(404, { code: 'JUSTIFICATION_NOT_FOUND' })

    expect(storage.retrieveJustification).toHaveBeenCalledWith({
      id: documentId,
    })
  })

  describe.each(['get', 'put'] as const)('%s', (method) => {
    it('rejects credentials that are missing, malformed or incorrect before validating the request', async () => {
      const invalidPath = '/justifications/not-a-uuid'
      const incorrectCredentials = [
        'Basic fixture-only',
        'Bearer fixture-rustfs-servicE',
      ]

      await agent[method](invalidPath)
        .expect(401, { code: 'UNAUTHORIZED' })
        .expect('WWW-Authenticate', 'Bearer')
        .expect('Cache-Control', 'no-store')

      for (const credential of incorrectCredentials) {
        await agent[method](path)
          .set('Authorization', credential)
          .expect(401, { code: 'UNAUTHORIZED' })
      }

      expect(storage.submitJustification).not.toHaveBeenCalled()
      expect(storage.retrieveJustification).not.toHaveBeenCalled()
    })

    it.each([undefined, ''])(
      'returns 503 when the service credential is unavailable (%s)',
      async (serviceToken) => {
        await agentFor(storage, serviceToken)
          [method](path)
          .set('Authorization', bearer)
          .expect(503, { code: 'SERVICE_UNAVAILABLE' })

        expect(storage.submitJustification).not.toHaveBeenCalled()
        expect(storage.retrieveJustification).not.toHaveBeenCalled()
      },
    )

    it('returns 400 for an invalid UUID before reading upload headers or accessing storage', async () => {
      await agent[method]('/justifications/not-a-uuid')
        .set('Authorization', bearer)
        .expect(400, { code: 'VALIDATION_FAILED' })

      expect(storage.submitJustification).not.toHaveBeenCalled()
      expect(storage.retrieveJustification).not.toHaveBeenCalled()
    })

    it.each([
      [
        ConfigurationError,
        'rustfs.RUSTFS_PORT.invalid_env',
        'NoSuchBucket',
        503,
        'SERVICE_UNAVAILABLE',
      ],
      [
        PersistenceError,
        'rustfs.unmapped',
        'NoSuchBucket',
        503,
        'SERVICE_UNAVAILABLE',
      ],
      [TypeError, '', 'TypeError', 500, 'INTERNAL_ERROR'],
    ] as const)(
      'sanitizes the response and log for %p',
      async (ErrorType, id, loggedType, status, code) => {
        const fileMarker = 'synthetic file bytes'
        const endpoint = 'http://fixture.invalid:9000'
        const details = 'arbitrary fixture error detail'
        const privateValues = [
          documentId,
          fixtureToken,
          fileMarker,
          endpoint,
          details,
        ]
        const privateMessage = privateValues.join(' ')
        const error = id
          ? new ErrorType(privateMessage, {
              id,
              cause: Object.assign(new Error(privateMessage), {
                name: loggedType,
              }),
            })
          : new TypeError(privateMessage)
        storage.retrieveJustification.mockRejectedValue(error)
        storage.submitJustification.mockRejectedValue(error)

        const call = agent[method](path).set('Authorization', bearer)
        if (method === 'put') {
          call.set('Content-Type', binaryType).send(Buffer.from(fileMarker))
        }
        const response = await call.expect(status, { code })

        expect(errorLog).toHaveLength(1)
        expect(errorLog[0]).toContain(
          method === 'put' ? 'submitJustification' : 'retrieveJustification',
        )
        expect(errorLog[0]).toContain(loggedType)
        if (id) {
          expect(errorLog[0]).toContain(id)
        }
        const diagnostics = JSON.stringify({
          headers: response.headers,
          body: response.body,
          errorLog,
        })
        for (const value of privateValues) {
          expect(diagnostics).not.toContain(value)
        }
      },
    )
  })

  it('rejects an unauthenticated upload before applying the size limit', async () => {
    await agent
      .put(path)
      .set('Content-Type', binaryType)
      .send(Buffer.alloc(maximumUploadBytes + 1))
      .expect(401, { code: 'UNAUTHORIZED' })

    expect(storage.submitJustification).not.toHaveBeenCalled()
    expect(storage.retrieveJustification).not.toHaveBeenCalled()
  })

  it('returns 400 for an empty body', async () => {
    await agent
      .put(path)
      .set('Authorization', bearer)
      .set('Content-Type', binaryType)
      .send(Buffer.alloc(0))
      .expect(400, { code: 'VALIDATION_FAILED' })

    expect(storage.submitJustification).not.toHaveBeenCalled()
  })

  it.each([
    { label: 'missing MIME', headers: {} },
    { label: 'invalid MIME', headers: { 'Content-Type': 'invalid' } },
    { label: 'wildcard MIME', headers: { 'Content-Type': 'application/*' } },
    {
      label: 'a bare parameter name',
      headers: { 'Content-Type': 'application/pdf; profile' },
    },
    {
      label: 'an empty parameter value',
      headers: { 'Content-Type': 'application/pdf; profile=;' },
    },
    {
      label: 'an unterminated quoted value',
      headers: { 'Content-Type': 'application/pdf; profile="a;b;' },
    },
    {
      label: 'whitespace around a parameter equals sign',
      headers: { 'Content-Type': 'application/pdf; profile =value' },
    },
    {
      label: 'compressed content',
      headers: { 'Content-Type': binaryType, 'Content-Encoding': 'gzip' },
    },
  ])('returns 415 for $label', async ({ headers }) => {
    await agent
      .put(`/justifications/${randomUUID()}`)
      .set('Authorization', bearer)
      .set(headers)
      .send(pdfBytes)
      .expect(415, { code: 'UNSUPPORTED_MEDIA_TYPE' })

    expect(storage.submitJustification).not.toHaveBeenCalled()
  })

  it('accepts a body of exactly 10 MiB', async () => {
    const bytes = Buffer.alloc(maximumUploadBytes, 0xe7)

    await agent
      .put(path)
      .set('Authorization', bearer)
      .set('Content-Type', binaryType)
      .send(bytes)
      .expect(201)

    expect(storage.submitJustification).toHaveBeenCalledTimes(1)
    const [{ justification }] = storage.submitJustification.mock.calls[0]
    expect(bytes.equals(justification.body)).toBe(true)
  })

  it('returns 413 when an upload sent in chunks without Content-Length exceeds 10 MiB', async () => {
    const upload = agent
      .put(path)
      .set('Authorization', bearer)
      .set('Content-Type', binaryType)
      .set('Transfer-Encoding', 'chunked')
      .expect(413, { code: 'PAYLOAD_TOO_LARGE' })

    upload.write(Buffer.alloc(maximumUploadBytes))
    upload.write(Buffer.from([0xe7]))
    await upload

    expect(storage.submitJustification).not.toHaveBeenCalled()
  })
})
