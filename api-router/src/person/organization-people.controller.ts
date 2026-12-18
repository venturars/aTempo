import {
  Body,
  Controller,
  Get,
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
import { PersonResponseDto } from './person-response.dto'
import { PersonService } from './person.service'

@ApiTags('people')
@ApiBearerAuth()
@UseGuards(AdminDirectoryGuard)
@Controller('organizations/:organizationId/people')
export class OrganizationPeopleController {
  constructor(private readonly people: PersonService) {}

  @Post()
  @ApiCreatedResponse({ type: PersonResponseDto })
  invite(
    @Param('organizationId') organizationId: string,
    @Body() body: InvitePersonDto,
    @Req() request: Request,
  ): Promise<PersonResponseDto> {
    return this.people.invite(
      organizationId,
      body,
      directoryAuthorization(request),
    )
  }

  @Get()
  @ApiOkResponse({ type: PersonResponseDto, isArray: true })
  list(
    @Param('organizationId') organizationId: string,
  ): Promise<PersonResponseDto[]> {
    return this.people.list(organizationId)
  }
}
