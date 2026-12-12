import { NoSuchBucket, NoSuchKey, NotFound } from '@aws-sdk/client-s3'
import { AtempoError } from '@atempo/errors'
import { fail } from '../shared/errors'

function fieldValue(record: unknown, field: string): unknown {
  if (typeof record !== 'object' || record === null) {
    return undefined
  }
  return (record as Record<string, unknown>)[field]
}

function stringField(record: unknown, field: string): string | undefined {
  const value = fieldValue(record, field)
  return typeof value === 'string' ? value : undefined
}

function httpStatus(error: object): number | undefined {
  const status = fieldValue(fieldValue(error, '$metadata'), 'httpStatusCode')
  return typeof status === 'number' ? status : undefined
}

function s3Name(error: object): string {
  return stringField(error, 'name') ?? ''
}

function s3Code(error: object): string {
  return stringField(error, 'Code') ?? stringField(error, 'code') ?? ''
}

function isMissingBucket(error: object): boolean {
  if (error instanceof NoSuchBucket) {
    return true
  }
  const name = s3Name(error)
  const code = s3Code(error)
  return name === 'NoSuchBucket' || code === 'NoSuchBucket'
}

function isMissingKeyCode(code: string, method: 'GET' | 'HEAD'): boolean {
  return code === 'NoSuchKey' || (method === 'HEAD' && code === 'NotFound')
}

function objectErrorName(error: object): string {
  if (error instanceof NoSuchKey) {
    return 'NoSuchKey'
  }
  if (error instanceof NotFound) {
    return 'NotFound'
  }
  return s3Name(error)
}

export function isMissingKey(error: unknown, method: 'GET' | 'HEAD'): boolean {
  if (typeof error !== 'object' || error === null) {
    return false
  }
  const status = httpStatus(error)
  if ((status !== undefined && status !== 404) || isMissingBucket(error)) {
    return false
  }
  const headers =
    method === 'HEAD'
      ? fieldValue(fieldValue(error, '$response'), 'headers')
      : undefined
  const headerCode = stringField(headers, 'x-amz-error-code')
  if (headerCode && !isMissingKeyCode(headerCode, method)) {
    return false
  }
  const code = s3Code(error) || headerCode
  if (code) {
    return isMissingKeyCode(code, method)
  }
  const name = objectErrorName(error)
  if (name === 'NoSuchKey') {
    return true
  }
  // El SDK también genera NotFound para un 404 vacío de un intermediario.
  return (
    method === 'HEAD' &&
    status === 404 &&
    name === 'NotFound' &&
    Boolean(stringField(headers, 'x-amz-request-id')?.trim())
  )
}

/** HeadBucket puede dar 403 a unas credenciales que solo ven objetos. */
export function isBucketAccessDeniedOnHead(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && httpStatus(error) === 403
  )
}

/** HeadBucket dio 404: el bucket no existe. Un 403 no dice nada del bucket. */
export function isMissingBucketOnHead(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false
  }
  const status = httpStatus(error)
  if (status !== undefined) {
    return status === 404
  }
  return (
    isMissingBucket(error) ||
    isMissingKeyCode(s3Code(error) || objectErrorName(error), 'HEAD')
  )
}

/**
 * La escritura condicional (`IfNoneMatch: '*'`) no se hizo porque la clave ya
 * existe: 412 PreconditionFailed. Un 409 ConditionalRequestConflict no entra:
 * significa que otra escritura sobre la misma clave está en curso y puede
 * fallar, así que la clave quizá no llegue a existir. Ese caso sale como
 * PersistenceError y quien llama puede reintentar.
 */
export function isKeyTakenError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false
  }
  return (
    httpStatus(error) === 412 ||
    s3Name(error) === 'PreconditionFailed' ||
    s3Code(error) === 'PreconditionFailed'
  )
}

export function rethrowS3(error: unknown): never {
  if (error instanceof AtempoError) {
    throw error
  }

  fail('rustfs', 'unmapped', {
    cause: error instanceof Error ? error : undefined,
  })
}
