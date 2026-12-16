import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common'
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger'
import type { Request } from 'express'
import { AuthService } from '../auth/auth.service'
import { directoryAuthorization } from '../auth/directory-authorization'
import {
  AttendanceCorrectionDto,
  AttendanceRecordDto,
  CheckInCodeDto,
  SessionDto,
  SessionsQueryDto,
} from './dto'
import { BearerGuard } from '../shared/bearer.guard'
import { ScopedTeacherAttendanceGuard } from './demo-attendance.guard'
import { AttendanceService } from './attendance.service'

@ApiTags('sessions')
@ApiBearerAuth()
@UseGuards(BearerGuard, ScopedTeacherAttendanceGuard)
@Controller('sessions')
export class SessionsController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly auth: AuthService,
  ) {}

  private actor(request: Request): Promise<string> {
    return this.auth.getDirectoryEmail(directoryAuthorization(request))
  }

  @Get()
  @ApiOkResponse({ type: SessionDto, isArray: true })
  async listSessions(
    @Query() query: SessionsQueryDto,
    @Req() request: Request,
  ): Promise<SessionDto[]> {
    return this.attendance.listSessions(query.date, await this.actor(request))
  }

  @Get(':sessionId')
  @ApiOkResponse({ type: SessionDto })
  async getSession(
    @Param('sessionId') sessionId: string,
    @Req() request: Request,
  ): Promise<SessionDto> {
    return this.attendance.getSession(sessionId, await this.actor(request))
  }

  @Get(':sessionId/attendances')
  @ApiOkResponse({ type: AttendanceRecordDto, isArray: true })
  async listAttendances(
    @Param('sessionId') sessionId: string,
    @Req() request: Request,
  ): Promise<AttendanceRecordDto[]> {
    return this.attendance.listAttendances(sessionId, await this.actor(request))
  }

  @Post(':sessionId/open')
  @HttpCode(200)
  @ApiOkResponse({ type: SessionDto })
  async openSession(
    @Param('sessionId') sessionId: string,
    @Req() request: Request,
  ): Promise<SessionDto> {
    return this.attendance.openSession(sessionId, await this.actor(request))
  }

  @Post(':sessionId/close')
  @HttpCode(200)
  @ApiOkResponse({ type: SessionDto })
  async closeSession(
    @Param('sessionId') sessionId: string,
    @Req() request: Request,
  ): Promise<SessionDto> {
    return this.attendance.closeSession(sessionId, await this.actor(request))
  }

  @Get(':sessionId/check-in-code')
  @ApiOkResponse({ type: CheckInCodeDto })
  async checkInCode(
    @Param('sessionId') sessionId: string,
    @Req() request: Request,
  ): Promise<CheckInCodeDto> {
    return this.attendance.checkInCode(sessionId, await this.actor(request))
  }

  @Put(':sessionId/attendances/:studentId')
  @ApiOkResponse({ type: AttendanceRecordDto })
  async correctAttendance(
    @Param('sessionId') sessionId: string,
    @Param('studentId') studentId: string,
    @Body() correction: AttendanceCorrectionDto,
    @Req() request: Request,
  ): Promise<AttendanceRecordDto> {
    return this.attendance.correctAttendance(
      sessionId,
      studentId,
      correction,
      await this.actor(request),
    )
  }
}
