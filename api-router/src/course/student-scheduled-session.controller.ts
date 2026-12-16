import {
  Controller,
  Get,
  Header,
  Req,
  Inject,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger'
import type { Request } from 'express'
import type { Sdk } from 'atempo-sdk'
import { mapAttendanceError } from '../attendance/map-attendance-error'
import { AuthService } from '../auth/auth.service'
import { directoryAuthorization } from '../auth/directory-authorization'
import { rejectForeignOrigin } from '../auth/web-origin'
import { civilDateAndTime } from '../contract/civil-date-time'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { StudentScheduledSessionResponseDto } from './student-scheduled-session.dto'

@ApiTags('courses')
@ApiBearerAuth()
@Controller('students/me/next-scheduled-session')
export class StudentScheduledSessionController {
  constructor(
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
    private readonly auth: AuthService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Consulta la próxima clase del alumno autenticado' })
  @ApiQuery({
    name: 'time_zone',
    type: String,
    required: true,
    example: 'Europe/Madrid',
    description:
      'Zona IANA del cliente. La búsqueda usa la zona configurada en el servidor.',
  })
  @ApiOkResponse({
    type: StudentScheduledSessionResponseDto,
    headers: {
      'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } },
    },
  })
  @ApiResponse({ status: 400, description: 'VALIDATION_FAILED' })
  @ApiResponse({ status: 401, description: 'INVALID_TOKEN' })
  @ApiResponse({ status: 403, description: 'FORBIDDEN' })
  @ApiResponse({
    status: 503,
    description: 'POSTGRES_API_UNAVAILABLE o AUTH_PROVIDER_UNAVAILABLE',
  })
  async getNextScheduledSession(
    @Req() request: Request,
    @Query() query: Record<string, unknown>,
  ): Promise<StudentScheduledSessionResponseDto> {
    if (
      request.headers.authorization === undefined &&
      request.headers.cookie !== undefined
    ) {
      rejectForeignOrigin(request.headers.origin)
    }
    const email = await this.requireEmailOwnership(
      directoryAuthorization(request),
    )
    civilDateAndTime(query, Date.now())
    const result = await this.sdk.plannedAttendance.getNextScheduledSession({
      actorEmail: email,
    })
    if (!result.ok) throw mapAttendanceError(result.error)
    const { session, openSessions } = result.value
    const project = (item: NonNullable<typeof session>) => ({
      session_id: item.sessionId,
      date: item.date,
      starts_at: item.startsAt,
      course_name: item.courseName,
    })
    return {
      session: session === null ? null : project(session),
      ...(openSessions.length === 0
        ? {}
        : { open_sessions: openSessions.map(project) }),
    }
  }

  private async requireEmailOwnership(authorization: string | undefined) {
    try {
      return await this.auth.requireEmailOwnership(authorization)
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        throw new ServiceUnavailableException({
          code: 'AUTH_PROVIDER_UNAVAILABLE',
        })
      }
      throw error
    }
  }
}
