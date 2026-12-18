import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common'
import type { Request } from 'express'
import type { Sdk } from 'atempo-sdk'
import { AuthService } from '../auth/auth.service'
import { directoryAuthorization } from '../auth/directory-authorization'
import { ContractException } from '../contract/contract-exception'
import { unwrapSdk } from '../contract/map-app-error'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import {
  accessCookieName,
  configuredWebOrigin,
  readCookie,
} from '../shared/cookies'
import { sampleTeacherEmail } from './class-template'
import type { CourseStudentDto } from './dto'
import { MOCK_ATTENDANCE_SDK, MOCK_ROSTER } from './mock-roster.token'

export function attendanceScopeUnavailable(): ContractException {
  return new ContractException(
    403,
    'Forbidden',
    'ATTENDANCE_SCOPE_UNAVAILABLE',
    'Esta operación solo está disponible para su clase en la demostración.',
  )
}

export function checkInCookieBearer(
  cookieHeader: string | undefined,
  origin: string | undefined,
): string {
  const token = readCookie(cookieHeader, accessCookieName)
  if (token === undefined) {
    throw new ContractException(
      401,
      'Unauthorized',
      'UNAUTHENTICATED',
      'La sesión no es válida o ha caducado.',
    )
  }
  if (origin !== configuredWebOrigin()) {
    throw new ContractException(
      403,
      'Forbidden',
      'WEB_ORIGIN_NOT_ALLOWED',
      'La petición no viene de la web de aTempo.',
    )
  }
  return `Bearer ${token}`
}

@Injectable()
export class DemoAttendanceAccess {
  constructor(
    private readonly auth: AuthService,
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
    @Optional()
    @Inject(MOCK_ROSTER)
    private readonly roster?: CourseStudentDto[],
    @Optional()
    @Inject(MOCK_ATTENDANCE_SDK)
    private readonly demoSdk?: Sdk,
  ) {}

  async assertAllowed(
    authorization: string | undefined,
    role: 'student' | 'teacher',
    allowPersistent = false,
  ): Promise<void> {
    const email = this.sdk.normalizeEmail(
      await this.auth.requireEmailOwnership(authorization),
    )
    if (this.sdk.usesPersistentDirectory === true && allowPersistent) {
      // Resolve the active role before the controller accepts any request.
      // Each operation also resolves the requested resource membership.
      if (role === 'teacher') {
        unwrapSdk(
          await this.sdk.getTeacherAttendanceContexts({ actorEmail: email }),
        )
      } else {
        unwrapSdk(
          await this.sdk.listStudentPlannedSessions({ actorEmail: email }),
        )
      }
      return
    }
    if (
      !this.roster ||
      !this.demoSdk ||
      this.sdk.usesPersistentDirectory !== false
    ) {
      throw attendanceScopeUnavailable()
    }
    const allowed =
      role === 'teacher'
        ? email === sampleTeacherEmail
        : this.roster.some(
            (student) =>
              student.email !== undefined &&
              this.sdk.normalizeEmail(student.email) === email,
          )
    if (!allowed) throw attendanceScopeUnavailable()

    // Una ficha pendiente o activa en el directorio deshabilita el acceso de ejemplo.
    const person = await this.sdk.hasDirectoryPerson({ email })
    if (!person.ok || person.value) throw attendanceScopeUnavailable()
  }
}

@Injectable()
export class DemoAttendanceGuard implements CanActivate {
  constructor(private readonly access: DemoAttendanceAccess) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>()
    await this.access.assertAllowed(
      directoryAuthorization(request),
      'teacher',
      true,
    )
    return true
  }
}

@Injectable()
export class ScopedTeacherAttendanceGuard implements CanActivate {
  constructor(private readonly access: DemoAttendanceAccess) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>()
    await this.access.assertAllowed(
      directoryAuthorization(request),
      'teacher',
      true,
    )
    return true
  }
}

@Injectable()
export class DemoStudentAttendanceGuard implements CanActivate {
  constructor(private readonly access: DemoAttendanceAccess) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>()
    await this.access.assertAllowed(
      directoryAuthorization(request),
      'student',
      true,
    )
    return true
  }
}

@Injectable()
export class DemoCheckInGuard implements CanActivate {
  constructor(private readonly access: DemoAttendanceAccess) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>()
    // La confirmación de cuenta y el recibo usan exclusivamente la sesión web.
    const authorization =
      request.body?.expected_email === undefined
        ? directoryAuthorization(request)
        : checkInCookieBearer(request.headers.cookie, request.headers.origin)
    await this.access.assertAllowed(authorization, 'student', true)
    return true
  }
}
