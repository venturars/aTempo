import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common'
import type { Request } from 'express'
import type { Sdk } from 'atempo-sdk'
import { AuthService } from '../auth/auth.service'
import { directoryAuthorization } from '../auth/directory-authorization'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { BearerGuard } from '../shared/bearer.guard'
import { sampleTeacherEmail } from './class-template'
import type { CourseStudentDto } from './dto'
import { MOCK_ATTENDANCE_SDK, MOCK_ROSTER } from './mock-roster.token'

@Injectable()
export class DemoAttendanceGuard implements CanActivate {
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

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>()
    new BearerGuard().canActivate(context)
    // La demo solo existe con un directorio no persistente conocido.
    if (this.sdk.usesPersistentDirectory !== false) {
      throw new ForbiddenException({ code: 'ATTENDANCE_SCOPE_UNAVAILABLE' })
    }
    const email = this.sdk.normalizeEmail(
      await this.auth.requireEmailOwnership(directoryAuthorization(request)),
    )
    const studentRoute =
      request.path.startsWith('/students/') ||
      request.path.startsWith('/check-ins')
    const allowed = studentRoute
      ? this.roster?.some(
          (student) => this.sdk.normalizeEmail(student.email) === email,
        )
      : email === sampleTeacherEmail
    // Solo el roster aislado de ejemplo permite usar estas rutas compartidas.
    // Una ficha real, incluso pendiente, nunca hereda el acceso de demostración.
    const person = await this.sdk.hasDirectoryPerson({ email })
    if (
      !this.roster ||
      !this.demoSdk ||
      !allowed ||
      !person.ok ||
      person.value
    ) {
      throw new ForbiddenException({ code: 'ATTENDANCE_SCOPE_UNAVAILABLE' })
    }
    return true
  }
}
