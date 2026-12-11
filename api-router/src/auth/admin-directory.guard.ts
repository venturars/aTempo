import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import type { Sdk } from 'atempo-sdk'
import type { Request } from 'express'
import { ContractException } from '../contract/contract-exception'
import { unwrapSdk } from '../contract/map-app-error'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { BearerGuard } from '../shared/bearer.guard'
import { AuthService } from './auth.service'
import type { MeResponseDto } from './me-response.dto'

@Injectable()
export class AdminDirectoryGuard implements CanActivate {
  private readonly credentials = new BearerGuard()

  constructor(
    private readonly auth: AuthService,
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>()
    const authorization = this.credentials.readAuthorization(request)
    const { person } = await this.getAuthenticatedUser(authorization)
    if (
      !person ||
      person.invitation_status !== 'active' ||
      !person.roles.includes('organization_admin')
    ) {
      throw this.forbidden()
    }

    const organizationId = await this.getOrganizationId(request)
    if (person.organization_id !== organizationId) {
      throw this.forbidden()
    }
    return true
  }

  private async getAuthenticatedUser(
    authorization: string,
  ): Promise<MeResponseDto> {
    try {
      return await this.auth.getAuthenticatedUser(authorization)
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error
      throw new ContractException(
        401,
        'Unauthorized',
        'UNAUTHENTICATED',
        'La sesión no es válida o ha caducado.',
      )
    }
  }

  private async getOrganizationId(
    request: Request,
  ): Promise<string | undefined> {
    const { organizationId, personId } = request.params
    if (typeof organizationId === 'string') return organizationId.trim()
    if (typeof personId === 'string') {
      return unwrapSdk(await this.sdk.getPerson({ personId })).organizationId
    }
    return undefined
  }

  private forbidden(): ContractException {
    return new ContractException(
      403,
      'Forbidden',
      'FORBIDDEN',
      'La cuenta no puede administrar esta organización.',
    )
  }
}
