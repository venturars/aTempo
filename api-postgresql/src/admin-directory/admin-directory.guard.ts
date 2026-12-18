import { timingSafeEqual } from 'node:crypto'
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import type { Request } from 'express'

@Injectable()
export class AdminDirectoryGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const token = process.env.ATEMPO_ADMIN_STATE_TOKEN?.trim()
    if (!token) throw new ServiceUnavailableException()

    const { headers } = context.switchToHttp().getRequest<Request>()
    const supplied = Buffer.from(headers.authorization ?? '')
    const expected = Buffer.from(`Bearer ${token}`)
    if (
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    ) {
      throw new UnauthorizedException()
    }
    return true
  }
}
