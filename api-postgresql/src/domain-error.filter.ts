import { AtempoError } from '@atempo/errors'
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
import { describeFailure, stackFrames } from './shared/describe-error'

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
  if (!(error instanceof AtempoError)) {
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
