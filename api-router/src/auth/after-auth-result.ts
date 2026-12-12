import {
  BadRequestException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common'
import type { AfterAuthValue, Person, Result } from 'atempo-sdk'
import { describeUnavailable } from '../contract/describe-failure'

// Traduce lo que devuelve afterAuth: la persona, null o la excepción HTTP.
// Login y register validan @IsEmail; GET /auth/me exige email no vacío en el JWT.
export function readAfterAuthResult(
  result: Result<AfterAuthValue>,
  logger: Logger,
): Person | null {
  assertAfterAuthAvailable(result, logger)
  return result.ok ? result.value.person : null
}

export function assertAfterAuthAvailable(
  result: Result<unknown>,
  logger: Logger,
): void {
  if (result.ok) return

  if (result.error.code === 'VALIDATION') {
    throw new BadRequestException({ code: 'VALIDATION' })
  }

  if (
    result.error.code === 'CONFIGURATION' ||
    result.error.code === 'PERSISTENCE'
  ) {
    logger.error(describeUnavailable(result.error))
    throw new ServiceUnavailableException({
      code: 'POSTGRES_API_UNAVAILABLE',
    })
  }
}
