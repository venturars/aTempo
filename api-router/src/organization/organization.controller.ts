import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'
import { AdminDirectoryGuard } from '../auth/admin-directory.guard'
import {
  getVerifiedActorEmail,
  getVerifiedActorId,
} from '../auth/verified-actor'
import type { Request } from 'express'
import { CreateOrganizationDto } from './create-organization.dto'
import {
  CreateOrganizationResponseDto,
  OrganizationResponseDto,
} from './organization-response.dto'
import { OrganizationService } from './organization.service'
import { PatchOrganizationDto } from './patch-organization.dto'

@ApiTags('organizations')
@ApiBearerAuth()
@UseGuards(AdminDirectoryGuard)
@Controller('organizations')
export class OrganizationController {
  constructor(private readonly organizations: OrganizationService) {}

  @Post()
  @ApiCreatedResponse({ type: CreateOrganizationResponseDto })
  create(
    @Body() body: CreateOrganizationDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: Request,
  ): Promise<CreateOrganizationResponseDto> {
    return this.organizations.create(
      body,
      key,
      getVerifiedActorEmail(request),
      getVerifiedActorId(request),
    )
  }

  @Get(':organizationId')
  @ApiOkResponse({ type: OrganizationResponseDto })
  get(
    @Param('organizationId') organizationId: string,
  ): Promise<OrganizationResponseDto> {
    return this.organizations.get(organizationId)
  }

  @Patch(':organizationId')
  @ApiOkResponse({ type: OrganizationResponseDto })
  patch(
    @Param('organizationId') organizationId: string,
    @Body() body: PatchOrganizationDto,
  ): Promise<OrganizationResponseDto> {
    return this.organizations.patch(organizationId, body)
  }
}
