import { ArgumentsHost, Catch, HttpException, Logger } from '@nestjs/common'
import { BaseExceptionFilter } from '@nestjs/core'
import type { Request, Response } from 'express'
import { ContractException, internalError } from './contract-exception'
import { describeUnexpected, stackFrames } from './describe-failure'

@Catch()
export class ContractExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(ContractExceptionFilter.name)

  catch(exception: unknown, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<Request>()
    if (
      exception instanceof HttpException &&
      !(exception instanceof ContractException) &&
      exception.getStatus() === 400 &&
      request.method === 'POST' &&
      /^\/auth\/invitations\/redeem\/?$/i.test(request.path)
    ) {
      const error = new ContractException(
        400,
        'Bad Request',
        'VALIDATION',
        'La petición debe contener un token de invitación válido.',
      )
      host
        .switchToHttp()
        .getResponse<Response>()
        .status(400)
        .json(error.getResponse())
      return
    }
    if (
      exception instanceof HttpException &&
      !(exception instanceof ContractException)
    ) {
      super.catch(exception, host)
      return
    }
    if (!(exception instanceof ContractException)) {
      this.logger.error(describeUnexpected(exception), stackFrames(exception))
    }
    const contractError =
      exception instanceof ContractException ? exception : internalError()
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(contractError.getStatus())
      .json(contractError.getResponse())
  }
}
