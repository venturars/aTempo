import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common'
import type { Request } from 'express'
import { ContractException } from '../contract/contract-exception'
import { readBearerToken } from './bearer-token'
import { accessCookieName, configuredWebOrigin, readCookie } from './cookies'

@Injectable()
export class BearerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>()
    const header = request.headers.authorization
    if (readBearerToken(header) !== undefined) {
      return true
    }
    if (readCookie(request.headers.cookie, accessCookieName) !== undefined) {
      if (this.isFromWebOrigin(request)) return true
      throw new ContractException(
        403,
        'Forbidden',
        'WEB_ORIGIN_NOT_ALLOWED',
        'La petición no viene de la web de aTempo.',
      )
    }
    throw new ContractException(
      401,
      'Unauthorized',
      'UNAUTHENTICATED',
      'La sesión no es válida o ha caducado.',
    )
  }

  private isFromWebOrigin(request: Request): boolean {
    const origin = request.headers.origin
    if (origin !== undefined) return origin === configuredWebOrigin()
    return request.method === 'GET' || request.method === 'HEAD'
  }
}
