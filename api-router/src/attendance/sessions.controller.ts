import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Req,
  Post,
  Put,
  Query,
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
import { AttendanceService } from './attendance.service'

@ApiTags('sessions')
@ApiBearerAuth()
@UseGuards(TeacherAttendanceGuard)
@Controller('sessions')
export class SessionsController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get()
  @ApiOkResponse({ type: SessionDto, isArray: true })
  listSessions(
    @Query() query: SessionsQueryDto,
    @Req() request: Request,
  ): Promise<SessionDto[]> {
    return this.attendance.listSessions(
      query.date,
      getVerifiedActorEmail(request),
    )
  }

  @Get(':sessionId')
  @ApiOkResponse({ type: SessionDto })
  getSession(
    @Param('sessionId') sessionId: string,
    @Req() request: Request,
  ): Promise<SessionDto> {
    return this.attendance.getSession(sessionId, getVerifiedActorEmail(request))
  }

  @Get(':sessionId/attendances')
  @ApiOkResponse({ type: AttendanceRecordDto, isArray: true })
  listAttendances(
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
    return this.attendance.openSession(
      sessionId,
      getVerifiedActorEmail(request),
    )
  }

  @Post(':sessionId/close')
  @HttpCode(200)
  @ApiOkResponse({ type: SessionDto })
  closeSession(
    @Param('sessionId') sessionId: string,
    @Req() request: Request,
  ): Promise<SessionDto> {
    return this.attendance.closeSession(
      sessionId,
      getVerifiedActorEmail(request),
    )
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
  correctAttendance(
    @Param('sessionId') sessionId: string,
    @Req() request: Request,
    @Param('studentId') studentId: string,
    @Body() correction: AttendanceCorrectionDto,
  ): Promise<AttendanceRecordDto> {
    return this.attendance.correctAttendance(
      sessionId,
      studentId,
      correction,
      getVerifiedActorEmail(request),
    )
  }
}
