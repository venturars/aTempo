import { Readable } from 'node:stream'
import {
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  NotFound,
  S3Client,
} from '@aws-sdk/client-s3'
import {
  assertJustification,
  retrieveJustification,
  checkDocumentIdTaken,
  PersistenceError,
  ValidationError,
} from '../src'
import {
  DOCUMENT_ID,
  missingBucketError,
  missingKeyError,
  missingObjectError,
  mockSend,
  resetDriver,
  validJustification,
} from './helpers'

afterEach(() => {
  resetDriver()
})

function s3Error(status: number, name?: string): Error {
  const error = new Error()
  if (name) error.name = name
  return Object.assign(error, { $metadata: { httpStatusCode: status } })
}

async function expectPersistenceCause(result: Promise<unknown>, cause: Error) {
  const error = await result.catch((caught: unknown) => caught)
  expect(error).toBeInstanceOf(PersistenceError)
  expect((error as Error).cause).toBe(cause)
}

describe('retrieveJustification', () => {
  it('lanza ValidationError si el UUID es inválido y no envía comandos S3', async () => {
    const calls = mockSend()

    await expect(
      retrieveJustification({ id: 'no-es-uuid' }),
    ).rejects.toBeInstanceOf(ValidationError)
    expect(calls).toEqual([])
  })

  it('devuelve { justification: null } si la clave no existe', async () => {
    const calls = mockSend(async (command) => {
      if (command instanceof GetObjectCommand) {
        throw missingObjectError()
      }
      throw new Error(`comando inesperado ${command.constructor.name}`)
    })

    await expect(retrieveJustification({ id: DOCUMENT_ID })).resolves.toEqual({
      justification: null,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toBeInstanceOf(GetObjectCommand)
    expect(calls[0].input).toEqual({
      Bucket: 'justifications',
      Key: DOCUMENT_ID,
    })
  })

  it('devuelve el justificante con document_id, content_type, body y etag', async () => {
    mockSend(async (command) => {
      if (command instanceof GetObjectCommand) {
        expect(command.input.Key).toBe(DOCUMENT_ID)
        return {
          ContentType: validJustification.content_type,
          Body: validJustification.body,
          ETag: '"etag-1"',
        }
      }
      throw new Error(`comando inesperado ${command.constructor.name}`)
    })

    await expect(
      retrieveJustification({ id: DOCUMENT_ID.toUpperCase() }),
    ).resolves.toEqual({
      justification: {
        document_id: DOCUMENT_ID,
        content_type: 'application/pdf',
        body: validJustification.body,
        etag: '"etag-1"',
      },
    })
  })

  it('lee un objeto sin Content-Type como application/octet-stream', async () => {
    // Un objeto subido al bucket por otra herramienta, sin Content-Type.
    mockSend(async () => ({ Body: validJustification.body, ETag: '"etag-1"' }))

    const { justification } = await retrieveJustification({ id: DOCUMENT_ID })
    expect(justification?.content_type).toBe('application/octet-stream')
    // Lo leído cumple las reglas del propio paquete.
    expect(() => assertJustification(justification!)).not.toThrow()
  })

  it.each([
    ['404 sin nombre de S3', s3Error(404)],
    // El SDK deserializa así un 404 HTTP sin cuerpo, también en GetObject.
    [
      '404 sin cuerpo',
      new NotFound({ $metadata: { httpStatusCode: 404 }, message: '' }),
    ],
    [
      '404 con otro código',
      Object.assign(s3Error(404, 'NotFound'), { Code: 'NoSuchVersion' }),
    ],
    ['fallo de conexión', new Error('ECONNREFUSED')],
    ['fallo del servicio', s3Error(503, 'ServiceUnavailable')],
    ['503 con nombre de clave ausente', s3Error(503, 'NoSuchKey')],
    ['bucket ausente', missingBucketError()],
  ] as const)(
    'conserva la causa de GetObject ante %s',
    async (_label, cause) => {
      const calls = mockSend(async () => {
        throw cause
      })
      await expectPersistenceCause(
        retrieveJustification({ id: DOCUMENT_ID }),
        cause,
      )
      expect(calls).toHaveLength(1)
      expect(calls[0]).toBeInstanceOf(GetObjectCommand)
    },
  )

  it('reconoce la clave ausente por el código NoSuchKey', async () => {
    mockSend(async (command) => {
      if (command instanceof GetObjectCommand) {
        throw Object.assign(s3Error(404), { Code: 'NoSuchKey' })
      }
      throw new Error(`comando inesperado ${command.constructor.name}`)
    })

    await expect(retrieveJustification({ id: DOCUMENT_ID })).resolves.toEqual({
      justification: null,
    })
  })
})

describe('checkDocumentIdTaken', () => {
  async function checkWithHeadResponses(
    objectHeaders: Record<string, string>,
    bucketStatus = 200,
  ) {
    const client = new S3Client({
      region: 'us-east-1',
      endpoint: 'http://rustfs.test',
      forcePathStyle: true,
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
      requestHandler: {
        handle: async (request: { path: string }) => {
          const isObject = request.path === `/justifications/${DOCUMENT_ID}`
          return {
            response: {
              statusCode: isObject ? 404 : bucketStatus,
              headers: isObject ? objectHeaders : {},
              body: Readable.from([]),
            },
          }
        },
      },
    })
    const failures: unknown[] = []
    const calls = mockSend(async (command) => {
      try {
        if (command instanceof HeadObjectCommand)
          return await client.send(command)
        if (command instanceof HeadBucketCommand)
          return await client.send(command)
        throw new Error(`comando inesperado ${command.constructor.name}`)
      } catch (error) {
        failures.push(error)
        throw error
      }
    })
    try {
      const result = await checkDocumentIdTaken({ id: DOCUMENT_ID }).catch(
        (error: unknown) => error,
      )
      return { result, calls, failures }
    } finally {
      client.destroy()
    }
  }

  it.each<[string, Record<string, string>]>([
    ['sin cabeceras', {}],
    ['con identificador genérico', { 'x-amzn-requestid': 'intermediario' }],
    ['con identificador S3 en blanco', { 'x-amz-request-id': ' ' }],
    [
      'de otro bucket',
      { 'x-amz-request-id': 'rustfs', 'x-amz-error-code': 'NoSuchBucket' },
    ],
    [
      'de otra versión',
      { 'x-amz-request-id': 'rustfs', 'x-amz-error-code': 'NoSuchVersion' },
    ],
  ])(
    'conserva el 404 %s de HeadObject sin consultar el bucket',
    async (_label, headers) => {
      const { result, calls, failures } = await checkWithHeadResponses(headers)
      expect(calls).toHaveLength(1)
      expect(calls[0]).toBeInstanceOf(HeadObjectCommand)
      expect(failures[0]).toBeInstanceOf(NotFound)
      expect(failures[0]).toMatchObject({ $metadata: { httpStatusCode: 404 } })
      expect(failures[0]).not.toHaveProperty('Code')
      expect(result).toBeInstanceOf(PersistenceError)
      expect((result as Error).cause).toBe(failures[0])
    },
  )

  it.each([200, 403])(
    'devuelve { taken: false } tras un 404 de RustFS y un %i de HeadBucket',
    async (bucketStatus) => {
      const { result, calls } = await checkWithHeadResponses(
        { 'x-amz-request-id': 'rustfs' },
        bucketStatus,
      )
      expect(result).toEqual({ taken: false })
      expect(calls).toHaveLength(2)
      expect(calls[0]).toBeInstanceOf(HeadObjectCommand)
      expect(calls[1]).toBeInstanceOf(HeadBucketCommand)
    },
  )

  it('conserva el segundo 404 cuando RustFS no encuentra el bucket', async () => {
    const { result, calls, failures } = await checkWithHeadResponses(
      { 'x-amz-request-id': 'rustfs' },
      404,
    )
    expect(calls).toHaveLength(2)
    expect(calls[0]).toBeInstanceOf(HeadObjectCommand)
    expect(calls[1]).toBeInstanceOf(HeadBucketCommand)
    expect(failures).toHaveLength(2)
    expect(result).toBeInstanceOf(PersistenceError)
    expect(result).toMatchObject({ id: 'rustfs.bucket.missing_bucket' })
    expect((result as Error).cause).toBe(failures[1])
  })

  it.each([
    ['404 sin nombre de S3', s3Error(404)],
    ['bucket ausente', missingBucketError()],
    ['acceso denegado', s3Error(403, 'AccessDenied')],
    ['fallo de conexión', new Error('ECONNREFUSED')],
  ] as const)(
    'conserva la causa de HeadObject ante %s sin consultar el bucket',
    async (_label, cause) => {
      const calls = mockSend(async () => {
        throw cause
      })
      await expectPersistenceCause(
        checkDocumentIdTaken({ id: DOCUMENT_ID }),
        cause,
      )
      expect(calls).toHaveLength(1)
      expect(calls[0]).toBeInstanceOf(HeadObjectCommand)
    },
  )

  it('lanza ValidationError si el UUID es inválido y no envía comandos S3', async () => {
    const calls = mockSend()

    await expect(
      checkDocumentIdTaken({ id: 'no-es-uuid' }),
    ).rejects.toBeInstanceOf(ValidationError)
    expect(calls).toEqual([])
  })

  it('devuelve { taken: true } si la clave está y { taken: false } si no', async () => {
    const calls = mockSend(async (command) => {
      if (command instanceof HeadBucketCommand) {
        return {}
      }
      if (!(command instanceof HeadObjectCommand)) {
        throw new Error(`comando inesperado ${command.constructor.name}`)
      }
      if (command.input.Key === DOCUMENT_ID) {
        return {}
      }
      throw missingKeyError()
    })

    await expect(checkDocumentIdTaken({ id: DOCUMENT_ID })).resolves.toEqual({
      taken: true,
    })
    await expect(
      checkDocumentIdTaken({
        id: 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee',
      }),
    ).resolves.toEqual({ taken: false })

    // La clave que falta pide además HeadBucket para confirmar el bucket.
    expect(calls).toHaveLength(3)
    expect(calls[2]).toBeInstanceOf(HeadBucketCommand)
    expect(calls[0]).toBeInstanceOf(HeadObjectCommand)
    expect(calls[0].input).toEqual({
      Bucket: 'justifications',
      Key: DOCUMENT_ID,
    })
    expect(calls[1].input.Bucket).toBe('justifications')
  })

  it('normaliza el UUID a minúsculas antes de consultar la clave', async () => {
    const calls = mockSend(async () => ({}))

    await expect(
      checkDocumentIdTaken({ id: DOCUMENT_ID.toUpperCase() }),
    ).resolves.toEqual({ taken: true })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toBeInstanceOf(HeadObjectCommand)
    expect(calls[0].input).toEqual({
      Bucket: 'justifications',
      Key: DOCUMENT_ID,
    })
  })

  it.each([
    ['fallo de conexión', new Error('ECONNRESET')],
    ['fallo del servicio', s3Error(503, 'ServiceUnavailable')],
    ['bucket ausente', s3Error(404, 'NotFound')],
  ] as const)(
    'conserva la causa de HeadBucket ante %s',
    async (_label, cause) => {
      const calls = mockSend(async (command) => {
        if (command instanceof HeadObjectCommand) throw missingKeyError()
        throw cause
      })
      await expectPersistenceCause(
        checkDocumentIdTaken({ id: DOCUMENT_ID }),
        cause,
      )
      expect(calls).toHaveLength(2)
      expect(calls[1]).toBeInstanceOf(HeadBucketCommand)
    },
  )
})
