import * as sdk from '../src'
import {
  check,
  retrieveJustification,
  checkDocumentIdTaken,
  submitJustification,
} from '../src'
import { ConfigurationError } from '@atempo/errors'
import { S3Client } from '@aws-sdk/client-s3'
import { endpointFromEnv } from '../src/rustfs/client'
import {
  DOCUMENT_ID,
  fillEnv,
  resetDriver,
  RUSTFS_ENV_KEYS,
  validJustification,
} from './helpers'

jest.mock('@aws-sdk/client-s3')

afterEach(() => {
  resetDriver()
  jest.clearAllMocks()
})

describe('configuración del cliente', () => {
  it.each([...RUSTFS_ENV_KEYS])(
    'lanza ConfigurationError si falta %s y no habla con S3',
    async (missing) => {
      fillEnv()
      delete process.env[missing]

      const result = check()
      await expect(result).rejects.toBeInstanceOf(ConfigurationError)
      await expect(result).rejects.toMatchObject({
        id: `rustfs.${missing}.missing_env`,
      })
    },
  )

  it.each([...RUSTFS_ENV_KEYS])(
    'lanza ConfigurationError si %s está vacío',
    async (key) => {
      fillEnv()
      process.env[key] = ''

      const result = check()
      await expect(result).rejects.toBeInstanceOf(ConfigurationError)
      await expect(result).rejects.toMatchObject({
        id: `rustfs.${key}.missing_env`,
      })
    },
  )

  it.each(['   ', '\t', ' \t '])(
    'check rechaza RUSTFS_ENDPOINT=%p antes de crear el cliente S3',
    async (value) => {
      fillEnv()
      process.env.RUSTFS_ENDPOINT = value

      const result = check()
      await expect(result).rejects.toBeInstanceOf(ConfigurationError)
      await expect(result).rejects.toMatchObject({
        id: 'rustfs.RUSTFS_ENDPOINT.invalid_env',
      })
      expect(S3Client).not.toHaveBeenCalled()
    },
  )

  it.each(['true', 'TRUE', 'True', '1', ' true '])(
    'RUSTFS_USE_SSL=%p usa https',
    (value) => {
      fillEnv()
      process.env.RUSTFS_USE_SSL = value
      expect(endpointFromEnv()).toBe('https://127.0.0.1:9000')
    },
  )

  it.each([
    'http://127.0.0.1:9000', // el valor de rustfs/.env.example
    '127.0.0.1:9000',
    'rustfs/bucket',
  ])(
    'RUSTFS_ENDPOINT=%p lanza ConfigurationError: tiene que ser solo el host',
    (value) => {
      fillEnv()
      process.env.RUSTFS_ENDPOINT = value
      expect(() => endpointFromEnv()).toThrow(ConfigurationError)
    },
  )

  it.each([
    [' rustfs ', ' 9000 ', 'false', 'http://rustfs:9000'],
    [' 127.0.0.1 ', '9443', 'true', 'https://127.0.0.1:9443'],
  ])(
    'check configura el cliente S3 para %p',
    async (host, port, ssl, endpoint) => {
      fillEnv()
      process.env.RUSTFS_ENDPOINT = host
      process.env.RUSTFS_PORT = port
      process.env.RUSTFS_USE_SSL = ssl

      await expect(check()).resolves.toEqual({ ok: true })
      expect(S3Client).toHaveBeenCalledWith(
        expect.objectContaining({ endpoint }),
      )
    },
  )

  it.each(['abc', '0', '65536', '90.5', '-1'])(
    'RUSTFS_PORT=%p lanza ConfigurationError',
    (value) => {
      fillEnv()
      process.env.RUSTFS_PORT = value
      expect(() => endpointFromEnv()).toThrow(ConfigurationError)
    },
  )

  it.each(['false', 'FALSE', '0'])('RUSTFS_USE_SSL=%p usa http', (value) => {
    fillEnv()
    process.env.RUSTFS_USE_SSL = value
    expect(endpointFromEnv()).toBe('http://127.0.0.1:9000')
  })

  it.each(['yes', 'on', 'ture'])(
    'RUSTFS_USE_SSL=%p lanza ConfigurationError en lugar de usar http',
    (value) => {
      fillEnv()
      process.env.RUSTFS_USE_SSL = value
      expect(() => endpointFromEnv()).toThrow(ConfigurationError)
    },
  )

  it('lanza ConfigurationError en submit, retrieve y check si falta una variable y no hay driver', async () => {
    fillEnv()
    delete process.env.RUSTFS_ENDPOINT

    await expect(
      submitJustification({ justification: validJustification }),
    ).rejects.toBeInstanceOf(ConfigurationError)
    await expect(
      retrieveJustification({ id: DOCUMENT_ID }),
    ).rejects.toBeInstanceOf(ConfigurationError)
    await expect(
      checkDocumentIdTaken({ id: DOCUMENT_ID }),
    ).rejects.toBeInstanceOf(ConfigurationError)
  })

  it('no exporta S3Client ni substituteSend', () => {
    expect(sdk).not.toHaveProperty('S3Client')
    expect(sdk).not.toHaveProperty('substituteSend')
    expect(sdk).not.toHaveProperty('resetClient')
  })
})
