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
  UseGuards,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'
import { AdminDirectoryGuard } from '../auth/admin-directory.guard'
import {
  CreateScheduledSessionBatchDto,
  ScheduledSessionBatchResponseDto,
  ScheduledSessionDto,
  ScheduledSessionResponseDto,
} from './scheduled-session.dto'
import { ScheduledSessionService } from './scheduled-session.service'

@ApiTags('courses')
@ApiBearerAuth()
@UseGuards(AdminDirectoryGuard)
@Controller(
  'organizations/:organizationId/courses/:courseId/scheduled-sessions',
)
export class ScheduledSessionsController {
  constructor(private readonly sessions: ScheduledSessionService) {}

  @Get()
  @ApiOkResponse({ type: [ScheduledSessionResponseDto] })
  list(
    @Param('organizationId') organizationId: string,
    @Param('courseId') courseId: string,
  ): Promise<ScheduledSessionResponseDto[]> {
    return this.sessions.list(organizationId, courseId)
  }

  @Post()
  @ApiCreatedResponse({ type: ScheduledSessionResponseDto })
  create(
    @Param('organizationId') organizationId: string,
    @Param('courseId') courseId: string,
    @Body() body: ScheduledSessionDto,
  ): Promise<ScheduledSessionResponseDto> {
    return this.sessions.create(organizationId, courseId, body)
  }

  @Post('batch')
  @ApiCreatedResponse({ type: ScheduledSessionBatchResponseDto })
  createBatch(
    @Param('organizationId') organizationId: string,
    @Param('courseId') courseId: string,
    @Body() body: CreateScheduledSessionBatchDto,
  ): Promise<ScheduledSessionBatchResponseDto> {
    return this.sessions.createBatch(organizationId, courseId, body)
  }

  @Patch(':sessionId')
  @ApiOkResponse({ type: ScheduledSessionResponseDto })
  modify(
    @Param('organizationId') organizationId: string,
    @Param('courseId') courseId: string,
    @Param('sessionId') sessionId: string,
    @Body() body: ScheduledSessionDto,
  ): Promise<ScheduledSessionResponseDto> {
    return this.sessions.modify(organizationId, courseId, sessionId, body)
  }

  @Delete(':sessionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  remove(
    @Param('organizationId') organizationId: string,
    @Param('courseId') courseId: string,
    @Param('sessionId') sessionId: string,
  ): Promise<void> {
    return this.sessions.remove(organizationId, courseId, sessionId)
  }
}
