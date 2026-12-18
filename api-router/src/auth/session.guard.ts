import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common'
import type { Request } from 'express'
import { AuthService } from './auth.service'
import { directoryAuthorization } from './directory-authorization'

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>()
    await this.auth.verifyAccessToken(directoryAuthorization(request))
    return true
  }
}
