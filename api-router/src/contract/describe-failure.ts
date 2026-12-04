import type { AppError } from 'atempo-sdk'

// El servicio al que apunta un 503 POSTGRES_API_UNAVAILABLE.
const UNAVAILABLE_SERVICE = 'api-postgresql'

// El mensaje que da pg cuando la conexión se cierra sin aviso. No trae código.
const UNEXPECTED_CLOSE_MESSAGE = 'Connection terminated unexpectedly'

// El nombre del error que da AbortSignal.timeout cuando se agota el tiempo.
const TIMEOUT_ERROR_NAME = 'TimeoutError'

// Estas funciones preparan el texto del registro. Solo salen nombres, códigos y
// textos fijos: un mensaje de error puede llevar datos personales o de conexión.

export function describeUnavailable(error: AppError): string {
  return `${error.code} en ${UNAVAILABLE_SERVICE}, causa: ${describeCause(error.cause)}`
}

export function describeUnexpected(error: unknown): string {
  // Lo que no es Error no se describe: un número lanzado no es un estado HTTP.
  if (!(error instanceof Error)) {
    return 'sin código'
  }
  return `${error.name}, ${describeCause(error)}`
}

/** Las líneas «at …» dicen dónde falló, sin repetir el mensaje del error. */
export function stackFrames(error: unknown): string | undefined {
  if (!(error instanceof Error)) {
    return undefined
  }
  return stackAfterMessage(error)
    ?.split('\n')
    .filter((line) => line.trimStart().startsWith('at '))
    .join('\n')
}

// El stack empieza con el nombre y el mensaje, que puede ocupar varias líneas y
// alguna puede empezar por «at ». Si el mensaje no aparece en el stack, no se
// sabe dónde termina y no se devuelve nada.
function stackAfterMessage(error: Error): string | undefined {
  const { stack, message } = error
  if (stack === undefined) {
    return undefined
  }
  if (message === '') {
    return stack.split('\n').slice(1).join('\n')
  }
  const messageStart = stack.indexOf(message)
  if (messageStart === -1) {
    return undefined
  }
  return stack.slice(messageStart + message.length)
}

// El orden importa: la DOMException del tiempo agotado también trae «code».
function describeCause(cause: unknown): string {
  // El estado HTTP de /health cuando no responde ok.
  if (typeof cause === 'number') {
    return `código ${cause}`
  }
  if (isTimeout(cause)) {
    return 'tiempo agotado'
  }
  if (!(cause instanceof Error)) {
    return 'sin código'
  }
  if (hasCode(cause)) {
    return `código ${String(cause.code)}`
  }
  // El TypeError de fetch guarda el código de red en su causa.
  if (hasCode(cause.cause)) {
    return `código ${String(cause.cause.code)}`
  }
  if (cause.message === UNEXPECTED_CLOSE_MESSAGE) {
    return 'cierre inesperado'
  }
  return 'sin código'
}

// AbortSignal.timeout da una DOMException. Se nombra aparte porque en Jest viene
// de otro contexto de JavaScript y no pasa «instanceof Error».
function isTimeout(cause: unknown): boolean {
  return (
    (cause instanceof Error || cause instanceof DOMException) &&
    cause.name === TIMEOUT_ERROR_NAME
  )
}

function hasCode(value: unknown): value is Error & { code: unknown } {
  return value instanceof Error && 'code' in value
}
