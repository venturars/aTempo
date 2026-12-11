import { AtempoError } from '@atempo/errors'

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
  const code = readCode(error)
  if (code !== undefined) {
    return `${error.name} ${code}`
  }
  return error.name
}

/** Los errores de Node traen `code`; algunos de S3 traen `Code`. */
function readCode(error: Error): string | undefined {
  if ('code' in error && error.code !== undefined) {
    return String(error.code)
  }
  if ('Code' in error && error.Code !== undefined) {
    return String(error.Code)
  }
  return undefined
}
