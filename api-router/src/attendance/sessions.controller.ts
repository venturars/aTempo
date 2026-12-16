import { UseGuards } from '@nestjs/common'
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common'
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger'
import {
  AttendanceCorrectionDto,
  AttendanceRecordDto,
  CheckInCodeDto,
  SessionDto,
  SessionsQueryDto,
} from './dto'
import { BearerGuard } from '../shared/bearer.guard'
import { DemoAttendanceGuard } from './demo-attendance.guard'
import { AttendanceService } from './attendance.service'

@ApiTags('sessions')
@ApiBearerAuth()
@UseGuards(BearerGuard, DemoAttendanceGuard)
@Controller('sessions')
export class SessionsController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get()
  @ApiOkResponse({ type: SessionDto, isArray: true })
  listSessions(@Query() query: SessionsQueryDto): Promise<SessionDto[]> {
    return this.attendance.listSessions(query.date)
  }

  @Get(':sessionId')
  @ApiOkResponse({ type: SessionDto })
  getSession(@Param('sessionId') sessionId: string): Promise<SessionDto> {
    return this.attendance.getSession(sessionId)
  }

  @Get(':sessionId/attendances')
  @ApiOkResponse({ type: AttendanceRecordDto, isArray: true })
  listAttendances(
    @Param('sessionId') sessionId: string,
  ): Promise<AttendanceRecordDto[]> {
    return this.attendance.listAttendances(sessionId)
  }

  @Post(':sessionId/open')
  @HttpCode(200)
  @ApiOkResponse({ type: SessionDto })
  openSession(@Param('sessionId') sessionId: string): Promise<SessionDto> {
    return this.attendance.openSession(sessionId)
  }

  @Post(':sessionId/close')
  @HttpCode(200)
  @ApiOkResponse({ type: SessionDto })
  closeSession(@Param('sessionId') sessionId: string): Promise<SessionDto> {
    return this.attendance.closeSession(sessionId)
  }

  @Get(':sessionId/check-in-code')
  @ApiOkResponse({ type: CheckInCodeDto })
  checkInCode(@Param('sessionId') sessionId: string): Promise<CheckInCodeDto> {
    return this.attendance.checkInCode(sessionId)
  }

  @Put(':sessionId/attendances/:studentId')
  @ApiOkResponse({ type: AttendanceRecordDto })
  correctAttendance(
    @Param('sessionId') sessionId: string,
    @Param('studentId') studentId: string,
    @Body() correction: AttendanceCorrectionDto,
  ): Promise<AttendanceRecordDto> {
    return this.attendance.correctAttendance(sessionId, studentId, correction)
  }
}
