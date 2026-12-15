import { PassThrough } from 'node:stream'
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import {
  PersistenceError,
  retrieveJustification,
  submitJustification,
} from '../src'
import {
  DOCUMENT_ID,
  mockSend,
  resetDriver,
  validJustification,
} from './helpers'

const deadlineMs = 10_000

beforeEach(() => {
  jest.useFakeTimers()
})

afterEach(() => {
  jest.useRealTimers()
  resetDriver()
})

it.each([
  [
    'PutObject',
    PutObjectCommand,
    () => submitJustification({ justification: validJustification }),
  ],
  [
    'GetObject',
    GetObjectCommand,
    () => retrieveJustification({ id: DOCUMENT_ID }),
  ],
] as const)(
  'cancela el envío pendiente de %s al vencer el plazo',
  async (_label, expectedCommand, operate) => {
    const onAbort = jest.fn()
    let signal: AbortSignal | undefined
    const calls = mockSend((_command, options) => {
      signal = options?.abortSignal
      return new Promise((_resolve, reject) => {
        signal?.addEventListener(
          'abort',
          () => {
            onAbort()
            reject(new Error('envío cancelado'))
          },
          { once: true },
        )
      })
    })

    const result = operate().catch((error: unknown) => error)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toBeInstanceOf(expectedCommand)
    expect(signal?.aborted).toBe(false)

    await jest.advanceTimersByTimeAsync(deadlineMs - 1)
    expect(onAbort).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)

    expect(await result).toBeInstanceOf(PersistenceError)
    expect(onAbort).toHaveBeenCalledTimes(1)
    expect(signal?.aborted).toBe(true)
    expect(jest.getTimerCount()).toBe(0)
  },
)

it('cierra el cuerpo parcial de GetObject con el plazo iniciado en el envío', async () => {
  const stream = new PassThrough()
  const onClose = jest.fn()
  stream.on('close', onClose)
  const partialBytes = jest.fn()
  const body = Object.assign(stream, {
    async transformToByteArray() {
      const chunks: Buffer[] = []
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        partialBytes(chunk)
        chunks.push(chunk)
      }
      return new Uint8Array(Buffer.concat(chunks))
    },
  })
  mockSend(async () => {
    await new Promise((resolve) => setTimeout(resolve, deadlineMs - 1))
    return { ContentType: 'application/pdf', Body: body }
  })

  try {
    const result = retrieveJustification({ id: DOCUMENT_ID }).catch(
      (error: unknown) => error,
    )
    stream.write(Buffer.from([0x61, 0x62]))
    await jest.advanceTimersByTimeAsync(deadlineMs - 1)
    expect(partialBytes).toHaveBeenCalledWith(Buffer.from([0x61, 0x62]))
    expect(stream.destroyed).toBe(false)

    await jest.advanceTimersByTimeAsync(1)
    expect(await result).toBeInstanceOf(PersistenceError)
    expect(stream.destroyed).toBe(true)
    expect(onClose).toHaveBeenCalledTimes(1)

    mockSend(async () => ({
      ContentType: 'application/pdf',
      Body: validJustification.body,
    }))
    await expect(
      retrieveJustification({ id: DOCUMENT_ID }),
    ).resolves.toMatchObject({
      justification: { body: validJustification.body },
    })
    expect(jest.getTimerCount()).toBe(0)
  } finally {
    stream.destroy()
  }
})
