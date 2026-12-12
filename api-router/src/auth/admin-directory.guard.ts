import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common'
import type { Request } from 'express'
import type { Sdk } from 'atempo-sdk'
import { ContractException } from '../contract/contract-exception'
import { unwrapSdk } from '../contract/map-app-error'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { BearerGuard } from '../shared/bearer.guard'
import { AuthService } from './auth.service'
import { directoryAuthorization } from './directory-authorization'

@Injectable()
export class AdminDirectoryGuard implements CanActivate {
  constructor(
    private readonly transport: BearerGuard,
    private readonly auth: AuthService,
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    this.transport.canActivate(context)
    if (!this.sdk.usesPersistentDirectory) return true

    const request = context
      .switchToHttp()
      .getRequest<Request<Record<string, string>, unknown, unknown>>()
    const authorization = directoryAuthorization(request)
    const { organizationId, personId } = request.params
    const submittedEmail = readSubmittedEmail(request.body)

    if (
      request.method === 'POST' &&
      organizationId === undefined &&
      personId === undefined
    ) {
      const actor = await this.auth.verifyAccessToken(authorization)
      if (
        submittedEmail !== undefined &&
        this.sdk.normalizeEmail(submittedEmail) !==
          this.sdk.normalizeEmail(actor.email)
      ) {
        throw forbiddenDirectoryAccess()
      }
      return true
    }

    const { person } = await this.auth.getAuthenticatedUser(authorization)
    if (!person || !person.roles.includes('organization_admin'))
      throw forbiddenDirectoryAccess()
    if (organizationId !== undefined) {
      if (organizationId !== person.organization_id)
        throw forbiddenDirectoryAccess()
      return true
    }
    if (personId === undefined) throw forbiddenDirectoryAccess()
    const target = unwrapSdk(await this.sdk.getPerson({ personId }))
    if (target.organizationId !== person.organization_id)
      throw forbiddenDirectoryAccess()
    if (
      target.id === person.id &&
      submittedEmail !== undefined &&
      this.sdk.normalizeEmail(submittedEmail) !== person.email
    ) {
      throw forbiddenDirectoryAccess()
    }
    return true
  }
}

function readSubmittedEmail(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || !('email' in body))
    return undefined
  return typeof body.email === 'string' ? body.email : undefined
}

function forbiddenDirectoryAccess(): ContractException {
  return new ContractException(
    403,
    'Forbidden',
    'FORBIDDEN',
    'Se requiere un administrador de la organización.',
  )
}
