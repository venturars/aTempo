import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common'
import type { Request } from 'express'
import { ContractException } from '../contract/contract-exception'
import { accessCookieName, readCookie } from './cookies'

// Deja pasar el Bearer de Electron o la cookie HttpOnly de la web.
@Injectable()
export class BearerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>()
    const header = request.headers.authorization
    if (typeof header === 'string' && /^Bearer \S+$/.test(header)) {
      return true
    }
    if (readCookie(request.headers.cookie, accessCookieName) !== undefined) {
      return true
    }
    throw new ContractException(
      401,
      'Unauthorized',
      'UNAUTHENTICATED',
      'La sesión no es válida o ha caducado.',
    )
  }
}
