import {
  Controller,
  Get,
  Header,
  Headers,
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
import type { Sdk } from 'atempo-sdk'
import { AuthService } from '../auth/auth.service'
import { validationFailed } from '../contract/contract-exception'
import { unwrapSdk } from '../contract/map-app-error'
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
      'Zona horaria IANA del cliente. Es el único parámetro admitido.',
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
    @Headers('authorization') authorization: string | undefined,
    @Query() query: Record<string, unknown>,
  ): Promise<StudentScheduledSessionResponseDto> {
    const asOf = Date.now()
    const email = await this.requireEmailOwnership(authorization)
    const { date, time } = civilDateAndTime(query, asOf)
    const session = unwrapSdk(
      await this.sdk.getNextScheduledSession({ actorEmail: email, date, time }),
    )

    if (session === null) return { session: null }

    return {
      session: {
        date: session.date,
        starts_at: session.startsAt,
        course_name: session.courseName,
      },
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

function civilDateAndTime(query: Record<string, unknown>, asOf: number) {
  const { time_zone: timeZone } = query
  if (
    Object.keys(query).length !== 1 ||
    typeof timeZone !== 'string' ||
    !/^[A-Za-z]/.test(timeZone)
  ) {
    throw invalidTimeZone()
  }

  let formatter: Intl.DateTimeFormat
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      calendar: 'iso8601',
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
  } catch (error) {
    if (error instanceof RangeError) throw invalidTimeZone()
    throw error
  }

  const { year, month, day, hour, minute } = Object.fromEntries(
    formatter.formatToParts(asOf).map(({ type, value }) => [type, value]),
  )
  return {
    date: `${year.padStart(4, '0')}-${month}-${day}`,
    time: `${hour}:${minute}`,
  }
}

function invalidTimeZone() {
  return validationFailed([
    {
      field: 'time_zone',
      message: 'Envía solo el parámetro time_zone con una zona horaria IANA.',
    },
  ])
}
