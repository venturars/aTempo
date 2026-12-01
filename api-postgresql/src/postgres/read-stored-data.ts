import { PersistenceError, ValidationError } from '@atempo/errors'

/**
 * En una lectura la petición ya era correcta: si el paquete rechaza una fila
 * guardada, el fallo es de los datos (503) y no de quien pregunta (400).
 */
export async function readStoredData<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read()
  } catch (error) {
    if (error instanceof ValidationError) {
      throw new PersistenceError(error.message, {
        id: error.id,
        entity: error.entity,
        field: error.field,
        cause: error,
      })
    }
    throw error
  }
}
