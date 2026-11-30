import { DomainError } from '@atempo/errors'
import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  HttpException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import { BaseExceptionFilter } from '@nestjs/core'

/** Traduce a HTTP los errores que un controller no captura. */
@Catch()
export class DomainErrorFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(DomainErrorFilter.name)

  override catch(exception: unknown, host: ArgumentsHost): void {
    // Los errores que ya son HTTP los responde NestJS como siempre.
    if (exception instanceof HttpException || this.isHttpError(exception)) {
      super.catch(exception, host)
      return
    }

    const answer = toHttpException(exception)
    if (answer instanceof ServiceUnavailableException) {
      this.logger.error(describeFailure(exception), stackFrames(exception))
    }
    super.catch(answer, host)
  }
}

function toHttpException(error: unknown): HttpException {
  if (!(error instanceof DomainError)) {
    return new ServiceUnavailableException()
  }

  switch (error.kind) {
    case 'VALIDATION':
      return new BadRequestException()
    case 'NOT_FOUND':
      return new NotFoundException()
    case 'CONFLICT':
      return new ConflictException()
    case 'CONFIGURATION':
    case 'PERSISTENCE':
      return new ServiceUnavailableException()
  }
}

// Al log solo van nombres y códigos: el mensaje de un error de PostgreSQL puede
// llevar datos personales o de conexión.
function describeFailure(error: unknown): string {
  if (error instanceof DomainError) {
    return `${error.id}, causa: ${describeError(error.cause)}`
  }
  return describeError(error)
}

function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'desconocida'
  }
  if ('code' in error) {
    return `${error.name} ${String(error.code)}`
  }
  return error.name
}

// Las líneas «at …» dicen dónde falló, sin repetir el mensaje del error.
function stackFrames(error: unknown): string | undefined {
  if (!(error instanceof Error)) {
    return undefined
  }
  return error.stack
    ?.split('\n')
    .filter((line) => line.trimStart().startsWith('at '))
    .join('\n')
}
