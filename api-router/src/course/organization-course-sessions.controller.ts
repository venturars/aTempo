import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'
import type { Request } from 'express'
import { BearerGuard } from '../shared/bearer.guard'
import {
  PatchScheduledSessionDto,
  ScheduledSessionBatchDto,
  ScheduledSessionBatchResponseDto,
  ScheduledSessionDto,
  ScheduledSessionResponseDto,
} from './planning.dto'
import { PlanningService } from './planning.service'

@ApiTags('courses')
@ApiBearerAuth()
@UseGuards(BearerGuard)
@Controller('organizations/:organizationId/courses/:courseId/sessions')
export class OrganizationCourseSessionsController {
  constructor(private readonly planning: PlanningService) {}

  @Get()
  @ApiOkResponse({ type: ScheduledSessionResponseDto, isArray: true })
  list(
    @Param('organizationId') organizationId: string,
    @Param('courseId') courseId: string,
    @Req() request: Request,
  ) {
    return this.planning.listSessions(organizationId, courseId, request)
  }

  @Post()
  @ApiCreatedResponse({ type: ScheduledSessionResponseDto })
  create(
    @Param('organizationId') organizationId: string,
    @Param('courseId') courseId: string,
    @Body() body: ScheduledSessionDto,
    @Req() request: Request,
  ) {
    return this.planning.createSession(organizationId, courseId, body, request)
  }

  @Post('batch')
  @ApiCreatedResponse({ type: ScheduledSessionBatchResponseDto })
  createBatch(
    @Param('organizationId') organizationId: string,
    @Param('courseId') courseId: string,
    @Body() body: ScheduledSessionBatchDto,
    @Req() request: Request,
  ) {
    return this.planning.createSessionBatch(
      organizationId,
      courseId,
      body,
      request,
    )
  }

  @Patch(':sessionId')
  @ApiOkResponse({ type: ScheduledSessionResponseDto })
  patch(
    @Param('organizationId') organizationId: string,
    @Param('courseId') courseId: string,
    @Param('sessionId') sessionId: string,
    @Body() body: PatchScheduledSessionDto,
    @Req() request: Request,
  ) {
    return this.planning.patchSession(
      organizationId,
      courseId,
      sessionId,
      body,
      request,
    )
  }

  @Delete(':sessionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  remove(
    @Param('organizationId') organizationId: string,
    @Param('courseId') courseId: string,
    @Param('sessionId') sessionId: string,
    @Req() request: Request,
  ) {
    return this.planning.removeSession(
      organizationId,
      courseId,
      sessionId,
      request,
    )
  }
}
