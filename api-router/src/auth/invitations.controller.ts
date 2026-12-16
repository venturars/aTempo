import {
  Body,
  Controller,
  Get,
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
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger'
import type { Sdk } from 'atempo-sdk'
import type { Request } from 'express'
import { conflict, ContractException } from '../contract/contract-exception'
import { unwrapSdk } from '../contract/map-app-error'
import { PersonResponseDto, toPersonJson } from '../person/person-response.dto'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { BearerGuard } from '../shared/bearer.guard'
import { AuthService } from './auth.service'
import { directoryAuthorization } from './directory-authorization'
import {
  RedeemInvitationDto,
  readInvitationRedemption,
} from './redeem-invitation.dto'
import { InvitationIdentityDto } from './web-session.dto'

@ApiTags('auth')
@ApiBearerAuth()
@UseGuards(BearerGuard)
@Controller('auth/invitations')
export class InvitationsController {
  constructor(
    private readonly auth: AuthService,
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
  ) {}

  @Get('identity')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Comprueba el correo verificado antes del canje' })
  @ApiOkResponse({ type: InvitationIdentityDto })
  @ApiResponse({ status: 401, description: 'UNAUTHENTICATED o INVALID_TOKEN' })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN o WEB_ORIGIN_NOT_ALLOWED',
  })
  async getInvitationIdentity(
    @Req() request: Request,
  ): Promise<InvitationIdentityDto> {
    const email = await this.auth.requireEmailOwnership(
      directoryAuthorization(request),
    )
    return { email: this.sdk.normalizeEmail(email) }
  }

  @Post('redeem')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Canjea una invitación con el correo verificado del destinatario',
    description: 'Acepta Bearer o la cookie de sesión desde el portal web.',
  })
  @ApiConsumes('application/json')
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
    description:
      'INVITATION_EXPIRED, INVITATION_ALREADY_USED o WEB_SESSION_CHANGED',
  })
  @ApiResponse({
    status: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    description: 'UNSUPPORTED_MEDIA_TYPE',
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
    const mediaType = request.get('Content-Type')?.split(';', 1)[0]
    if (mediaType?.trim().toLowerCase() !== 'application/json') {
      throw new ContractException(
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        'Unsupported Media Type',
        'UNSUPPORTED_MEDIA_TYPE',
        'El canje de la invitación requiere un cuerpo JSON.',
      )
    }
    const { token, expectedEmail } = readInvitationRedemption(body)
    if (
      request.headers.authorization === undefined &&
      expectedEmail === undefined
    ) {
      throw new ContractException(
        400,
        'Bad Request',
        'VALIDATION',
        'El correo confirmado es obligatorio para el canje web.',
      )
    }
    if (
      expectedEmail !== undefined &&
      this.sdk.normalizeEmail(expectedEmail) !==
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
