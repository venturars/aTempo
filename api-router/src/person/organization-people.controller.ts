import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
import type { Request } from 'express'
import { AdminDirectoryGuard } from '../auth/admin-directory.guard'
import { directoryAuthorization } from '../auth/directory-authorization'
import { InvitePersonDto } from './invite-person.dto'
import { AdminPersonResponseDto } from './person-response.dto'
import { PersonService } from './person.service'

@ApiTags('people')
@ApiBearerAuth()
@UseGuards(AdminDirectoryGuard)
@Controller('organizations/:organizationId/people')
export class OrganizationPeopleController {
  constructor(private readonly people: PersonService) {}

  @Post()
  @ApiCreatedResponse({ type: AdminPersonResponseDto })
  invite(
    @Param('organizationId') organizationId: string,
    @Body() body: InvitePersonDto,
    @Req() request: Request,
  ): Promise<AdminPersonResponseDto> {
    return this.people.invite(
      organizationId,
      body,
      directoryAuthorization(request),
    )
  }

  @Post(':personId/invitation/retry')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: AdminPersonResponseDto })
  retryInvitation(
    @Param('organizationId') organizationId: string,
    @Param('personId') personId: string,
    @Req() request: Request,
  ): Promise<AdminPersonResponseDto> {
    return this.people.retryInvitation(
      organizationId,
      personId,
      directoryAuthorization(request),
    )
  }

  @Get()
  @ApiOkResponse({ type: AdminPersonResponseDto, isArray: true })
  list(
    @Param('organizationId') organizationId: string,
  ): Promise<AdminPersonResponseDto[]> {
    return this.people.list(organizationId)
  }
}
