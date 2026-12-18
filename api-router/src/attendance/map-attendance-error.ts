import { Logger } from '@nestjs/common'
import type { AppError } from 'atempo-sdk'
import {
  ContractException,
  conflict,
  notFound,
  validationFailed,
} from '../contract/contract-exception'
import { mapAppError } from '../contract/map-app-error'

const logger = new Logger('mapAttendanceError')

// Traduce un error de las reglas de sesión y asistencia de la SDK a la respuesta del contrato v1.
// El código de la respuesta es el `reason` del error, que es el que ya respondían las rutas de asistencia.
export function mapAttendanceError(error: AppError): ContractException {
  if (error.code === 'PERSISTENCE' || error.code === 'CONFIGURATION') {
    if (error.reason === 'POSTGRES_ADMIN_DIRECTORY_UNAVAILABLE') {
      return mapAppError(error)
    }
    logger.error(
      `${error.code} en api-sqlite (${error.reason ?? 'sin código'})`,
    )
    return new ContractException(
      503,
      'Service Unavailable',
      'SERVICE_UNAVAILABLE',
      error.message,
    )
  }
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
