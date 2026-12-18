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
import { getVerifiedActorEmail } from '../auth/verified-actor'
import { TeacherAttendanceGuard } from './teacher-attendance.guard'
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
@UseGuards(BearerGuard, ScopedTeacherAttendanceGuard, TeacherAttendanceGuard)
@Controller('sessions')
export class SessionsController {
  constructor(private readonly attendance: AttendanceService) {}

  private withTimeZone(session: SessionDto): SessionDto {
    if (this.attendance.usesMockRoster) return session
    return {
      ...session,
      timeZone: process.env.ATEMPO_ATTENDANCE_TIME_ZONE?.trim() || 'UTC',
    }
  }

  @Get()
  @ApiOkResponse({ type: SessionDto, isArray: true })
  listSessions(
    @Query() query: SessionsQueryDto,
    @Req() request: Request,
  ): Promise<SessionDto[]> {
    return this.attendance
      .listSessions(query.date, getVerifiedActorEmail(request))
      .then((sessions) => sessions.map((session) => this.withTimeZone(session)))
  }

  @Get(':sessionId')
  @ApiOkResponse({ type: SessionDto })
  getSession(
    @Param('sessionId') sessionId: string,
    @Req() request: Request,
  ): Promise<SessionDto> {
    return this.attendance
      .getSession(sessionId, getVerifiedActorEmail(request))
      .then((session) => this.withTimeZone(session))
  }

  @Get(':sessionId/attendances')
  @ApiOkResponse({ type: AttendanceRecordDto, isArray: true })
  async listAttendances(
    @Param('sessionId') sessionId: string,
    @Req() request: Request,
  ): Promise<AttendanceRecordDto[]> {
    return this.attendance.listAttendances(
      sessionId,
      getVerifiedActorEmail(request),
    )
  }

  @Post(':sessionId/open')
  @HttpCode(200)
  @ApiOkResponse({ type: SessionDto })
  openSession(
    @Param('sessionId') sessionId: string,
    @Req() request: Request,
  ): Promise<SessionDto> {
    return this.attendance
      .openSession(sessionId, getVerifiedActorEmail(request))
      .then((session) => this.withTimeZone(session))
  }

  @Post(':sessionId/close')
  @HttpCode(200)
  @ApiOkResponse({ type: SessionDto })
  closeSession(
    @Param('sessionId') sessionId: string,
    @Req() request: Request,
  ): Promise<SessionDto> {
    return this.attendance
      .closeSession(sessionId, getVerifiedActorEmail(request))
      .then((session) => this.withTimeZone(session))
  }

  @Get(':sessionId/check-in-code')
  @ApiOkResponse({ type: CheckInCodeDto })
  checkInCode(
    @Param('sessionId') sessionId: string,
    @Req() request: Request,
  ): Promise<CheckInCodeDto> {
    return this.attendance.checkInCode(
      sessionId,
      getVerifiedActorEmail(request),
    )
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
      getVerifiedActorEmail(request),
    )
  }
}
