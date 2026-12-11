import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common'
import type { Request } from 'express'
import { ContractException } from '../contract/contract-exception'
import { accessCookieName, configuredWebOrigin, readCookie } from './cookies'

@Injectable()
export class BearerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    this.readAuthorization(context.switchToHttp().getRequest<Request>())
    return true
  }

  readAuthorization(request: Request): string {
    const header = request.headers.authorization
    if (typeof header === 'string' && /^Bearer \S+$/.test(header)) {
      return header
    }
    const token = readCookie(request.headers.cookie, accessCookieName)
    if (token !== undefined) {
      if (this.isFromWebOrigin(request)) return `Bearer ${token}`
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
