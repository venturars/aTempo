import {
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger'
import type { Sdk } from 'atempo-sdk'
import type { Request } from 'express'
import { unwrapSdk } from '../contract/map-app-error'
import { conflict } from '../contract/contract-exception'
import { PersonResponseDto, toPersonJson } from '../person/person-response.dto'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { BearerGuard } from '../shared/bearer.guard'
import { AuthService } from './auth.service'
import { directoryAuthorization } from './directory-authorization'
import {
  RedeemInvitationDto,
  readInvitationToken,
} from './redeem-invitation.dto'

@ApiTags('auth')
@ApiBearerAuth()
@UseGuards(BearerGuard)
@Controller('auth/invitations')
export class InvitationsController {
  constructor(
    private readonly auth: AuthService,
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
  ) {}

  @Post('redeem')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Canjea una invitación con el correo verificado del destinatario',
    description: 'Acepta Bearer o la cookie de sesión desde el portal web.',
  })
  @ApiBody({ type: RedeemInvitationDto })
  @ApiOkResponse({
    type: PersonResponseDto,
    headers: {
      'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } },
    },
  })
  @ApiResponse({ status: 400, description: 'VALIDATION' })
  @ApiResponse({
    status: 401,
    description: 'UNAUTHENTICATED o INVALID_TOKEN',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN o WEB_ORIGIN_NOT_ALLOWED',
  })
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description: 'INVITATION_EXPIRED o INVITATION_ALREADY_USED',
  })
  @ApiResponse({
    status: 503,
    description: 'POSTGRES_API_UNAVAILABLE o AUTH_PROVIDER_UNAVAILABLE',
  })
  async redeemPersonInvitation(
    @Body() body: unknown,
    @Req() request: Request,
  ): Promise<PersonResponseDto> {
    const actorEmail = await this.auth.requireEmailOwnership(
      directoryAuthorization(request),
    )
    const token = readInvitationToken(body)
    if (
      typeof body === 'object' &&
      body !== null &&
      'expected_email' in body &&
      typeof body.expected_email === 'string' &&
      this.sdk.normalizeEmail(body.expected_email) !==
        this.sdk.normalizeEmail(actorEmail)
    ) {
      throw conflict('WEB_SESSION_CHANGED', 'La sesión web ha cambiado.')
    }
    const person = unwrapSdk(
      await this.sdk.redeemPersonInvitation({ token, actorEmail }),
    )
    return toPersonJson(person)
  }
}
