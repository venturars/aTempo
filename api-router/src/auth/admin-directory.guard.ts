import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common'
import type { Request } from 'express'
import type { Sdk } from 'atempo-sdk'
import { ContractException } from '../contract/contract-exception'
import { unwrapSdk } from '../contract/map-app-error'
import { toPersonJson } from '../person/person-response.dto'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { BearerGuard } from '../shared/bearer.guard'
import { AuthService } from './auth.service'
import type { MeResponseDto } from './me-response.dto'
import { directoryAuthorization } from './directory-authorization'
import { setVerifiedActorEmail, setVerifiedActorId } from './verified-actor'

@Injectable()
export class AdminDirectoryGuard implements CanActivate {
  constructor(
    private readonly transport: BearerGuard,
    private readonly auth: AuthService,
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    this.transport.canActivate(context)
    const request = context
      .switchToHttp()
      .getRequest<Request<Record<string, string>, unknown, unknown>>()
    const authorization = directoryAuthorization(request)
    if (
      request.method === 'POST' &&
      /\/organizations\/?$/.test(request.path) &&
      request.headers['idempotency-key'] !== undefined
    ) {
      setVerifiedActorId(
        request,
        await this.auth.verifyAccountId(authorization),
      )
    }

    const { organizationId, personId } = request.params
    const submittedEmail = readSubmittedEmail(request.body)

    if (
      request.method === 'POST' &&
      organizationId === undefined &&
      personId === undefined
    ) {
      const email = await this.auth.requireEmailOwnership(authorization)
      if (
        submittedEmail !== undefined &&
        this.sdk.normalizeEmail(submittedEmail) !==
          this.sdk.normalizeEmail(email)
      ) {
        throw forbiddenDirectoryAccess()
      }
      setVerifiedActorEmail(request, email)
      return true
    }

    const { email, person } = await this.getAuthenticatedUser(authorization)
    if (
      !person ||
      person.invitation_status !== 'active' ||
      !person.roles.includes('organization_admin')
    )
      throw forbiddenDirectoryAccess()
    if (organizationId !== undefined) {
      if (organizationId !== person.organization_id)
        throw forbiddenDirectoryAccess()
      setVerifiedActorEmail(request, email)
      return true
    }
    if (personId === undefined) throw forbiddenDirectoryAccess()
    const target = unwrapSdk(await this.sdk.getPerson({ personId }))
    if (target.organizationId !== person.organization_id)
      throw forbiddenDirectoryAccess()
    if (
      target.id === person.id &&
      submittedEmail !== undefined &&
      this.sdk.normalizeEmail(submittedEmail) !==
        this.sdk.normalizeEmail(person.email)
    ) {
      throw forbiddenDirectoryAccess()
    }
    setVerifiedActorEmail(request, email)
    return true
  }

  private async getAuthenticatedUser(
    authorization: string | undefined,
  ): Promise<MeResponseDto> {
    if (!this.sdk.usesPersistentDirectory) {
      const { email, emailVerified } =
        await this.auth.verifyAccessToken(authorization)
      const person = emailVerified
        ? await this.sdk.persons.findByEmail(this.sdk.normalizeEmail(email))
        : null
      return { email, person: person ? toPersonJson(person) : null }
    }
    try {
      return await this.auth.getAuthenticatedUser(authorization)
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        const response = error.getResponse()
        if (
          typeof response === 'object' &&
          'code' in response &&
          response.code === 'POSTGRES_API_UNAVAILABLE'
        ) {
          throw new ContractException(
            503,
            'Service Unavailable',
            response.code,
            'El directorio no está disponible en este momento.',
          )
        }
      }
      throw error
    }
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
