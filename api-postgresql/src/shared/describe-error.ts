import { AtempoError } from '@atempo/errors'

// El mensaje que da pg cuando la conexión se cierra sin aviso. No trae código.
const UNEXPECTED_CLOSE_MESSAGE = 'Connection terminated unexpectedly'

/**
 * Describe un fallo para el log. Solo salen nombres, códigos y textos fijos: el
 * mensaje de un error de PostgreSQL puede llevar datos personales o de conexión.
 */
export function describeFailure(error: unknown): string {
  if (error instanceof AtempoError) {
    return `${error.id}, causa: ${describeError(error.cause)}`
  }
  return describeError(error)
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

function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'desconocida'
  }
  if ('code' in error) {
    return `${error.name} ${String(error.code)}`
  }
  if (error.message === UNEXPECTED_CLOSE_MESSAGE) {
    return `${error.name} cierre inesperado`
  }
  return error.name
}
