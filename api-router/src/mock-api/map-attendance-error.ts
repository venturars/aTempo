import type { AppError } from 'atempo-sdk'
import {
  ContractException,
  conflict,
  notFound,
  validationFailed,
} from '../contract/contract-exception'
import { mapAppError } from '../contract/map-app-error'

// Traduce un error de las reglas de sesión y asistencia de la SDK a la respuesta del contrato v1.
// El código de la respuesta es el `reason` del error, que es el que el mock ya respondía.
export function mapAttendanceError(error: AppError): ContractException {
  if (error.reason === undefined) {
    return mapAppError(error)
  }
  if (error.reason === 'ABSENT_WITH_CHECK_IN_TIME') {
    return validationFailed([{ field: 'checkedInAt', message: error.message }])
  }
  if (error.code === 'CONFLICT') {
    return conflict(error.reason, error.message)
  }
  if (error.code === 'NOT_FOUND') {
    return notFound(error.reason, error.message)
  }
  if (error.code === 'VALIDATION') {
    return new ContractException(
      400,
      'Bad Request',
      error.reason,
      error.message,
    )
  }
  return mapAppError(error)
}
