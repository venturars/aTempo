import { AtempoError } from '@atempo/errors'

const nodeCodes = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EPIPE',
  'ETIMEDOUT',
])

const s3Codes = new Set([
  'AccessDenied',
  'Forbidden',
  'InternalError',
  'InvalidAccessKeyId',
  'NoSuchBucket',
  'NoSuchKey',
  'NotFound',
  'RequestTimeout',
  'ServiceUnavailable',
  'SignatureDoesNotMatch',
  'SlowDown',
])

const errorNames = new Set([
  'AbortError',
  'AggregateError',
  'Error',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'S3ServiceException',
  'SyntaxError',
  'TimeoutError',
  'TypeError',
  'URIError',
  ...s3Codes,
])

/**
 * Describe un fallo para el log. Solo salen el id del error, nombres y
 * códigos: el mensaje de un error de S3 puede llevar el endpoint o las
 * credenciales.
 */
export function describeFailure(error: unknown): string {
  if (error instanceof AtempoError) {
    return `${error.id}, causa: ${describeError(error.cause)}`
  }
  return describeError(error)
}

function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'desconocida'
  }
  const name = recognizedValue(error.name, errorNames) ?? 'Error'
  const code = readCode(error)
  if (code !== undefined) {
    return `${name} ${code}`
  }
  return name
}

/** Los errores de Node traen `code`; algunos de S3 traen `Code`. */
function readCode(error: Error): string | undefined {
  const code = 'code' in error ? error.code : undefined
  if (code !== undefined) {
    return recognizedValue(code, nodeCodes)
  }
  return 'Code' in error ? recognizedValue(error.Code, s3Codes) : undefined
}

function recognizedValue(value: unknown, allowed: ReadonlySet<string>) {
  return typeof value === 'string' && allowed.has(value) ? value : undefined
}
