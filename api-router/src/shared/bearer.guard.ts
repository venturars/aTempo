import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common'
import type { Request } from 'express'
import { ContractException } from '../contract/contract-exception'
import { accessCookieName, configuredWebOrigin, readCookie } from './cookies'

// Deja pasar el Bearer de Electron o la cookie HttpOnly de la web.
// La cookie viaja sola en cualquier petición del navegador, así que solo vale desde el
// origen de la web: con otro Origin, o sin Origin en una escritura, se rechaza (CSRF).
@Injectable()
export class BearerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>()
    const header = request.headers.authorization
    if (typeof header === 'string' && /^Bearer \S+$/.test(header)) {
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
    // Los navegadores pueden omitir Origin en un GET del mismo origen; nunca en un POST, PATCH o DELETE.
    return request.method === 'GET' || request.method === 'HEAD'
  }
}
