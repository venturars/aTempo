import { Logger } from '@nestjs/common'
import { AppError, Result } from 'atempo-sdk'
import { conflict, ContractException, notFound } from './contract-exception'
import { describeUnavailable } from './describe-failure'

const logger = new Logger('mapAppError')

export function mapAppError(error: AppError): ContractException {
  if (error.code === 'VALIDATION') {
    return new ContractException(
      400,
      'Bad Request',
      'VALIDATION',
      error.message,
    )
  }
  if (error.code === 'FORBIDDEN') {
    return new ContractException(403, 'Forbidden', 'FORBIDDEN', error.message)
  }
  if (error.code === 'CONFLICT') {
    return conflict(error.reason ?? 'CONFLICT', error.message)
  }
  if (error.code === 'NOT_FOUND') {
    return notFound('NOT_FOUND', error.message)
  }
  if (error.code === 'AI_UNAVAILABLE') {
    return new ContractException(
      502,
      'Bad Gateway',
      'AI_UNAVAILABLE',
      error.message,
    )
  }
  logger.error(describeUnavailable(error))
  return new ContractException(
    503,
    'Service Unavailable',
    'POSTGRES_API_UNAVAILABLE',
    error.message,
  )
}

export function unwrapSdk<T>(result: Result<T>): T {
  if (result.ok) {
    return result.value
  }
  throw mapAppError(result.error)
}
