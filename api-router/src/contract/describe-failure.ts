import type { AppError } from 'atempo-sdk'

// El servicio al que apunta un 503 POSTGRES_API_UNAVAILABLE.
const UNAVAILABLE_SERVICE = 'api-postgresql'

// El mensaje que da pg cuando la conexión se cierra sin aviso. No trae código.
const UNEXPECTED_CLOSE_MESSAGE = 'Connection terminated unexpectedly'

// Estas funciones preparan el texto del registro. Solo salen nombres, códigos y
// textos fijos: un mensaje de error puede llevar datos personales o de conexión.

export function describeUnavailable(error: AppError): string {
  return `${error.code} en ${UNAVAILABLE_SERVICE}, causa: ${describeCause(error.cause)}`
}

export function describeUnexpected(error: unknown): string {
  if (!(error instanceof Error)) {
    return describeCause(error)
  }
  return `${error.name}, ${describeCause(error)}`
}

/** Las líneas «at …» dicen dónde falló, sin repetir el mensaje del error. */
export function stackFrames(error: unknown): string | undefined {
  if (!(error instanceof Error)) {
    return undefined
  }
  return error.stack
    ?.split('\n')
    .filter((line) => line.trimStart().startsWith('at '))
    .join('\n')
}

function describeCause(cause: unknown): string {
  if (!(cause instanceof Error)) {
    return 'sin código'
  }
  if ('code' in cause) {
    return `código ${String(cause.code)}`
  }
  if (cause.message === UNEXPECTED_CLOSE_MESSAGE) {
    return 'cierre inesperado'
  }
  return 'sin código'
}
