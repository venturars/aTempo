import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { AuthService } from '../auth/auth.service'
import { directoryAuthorization } from '../auth/directory-authorization'
import { setVerifiedActorEmail } from '../auth/verified-actor'
import { BearerGuard } from '../shared/bearer.guard'
import { AttendanceService } from './attendance.service'

@Injectable()
export class TeacherAttendanceGuard implements CanActivate {
  constructor(
    private readonly transport: BearerGuard,
    private readonly auth: AuthService,
    private readonly attendance: AttendanceService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    this.transport.canActivate(context)
    const http = context.switchToHttp()
    http.getResponse<Response>().setHeader('Cache-Control', 'no-store')
    if (!this.attendance.usesMockRoster) {
      const request = http.getRequest<Request>()
      const email = await this.auth.requireEmailOwnership(
        directoryAuthorization(request),
      )
      setVerifiedActorEmail(request, email)
    }
    return true
  }
}
