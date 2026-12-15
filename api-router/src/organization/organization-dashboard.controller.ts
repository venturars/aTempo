import { Controller, Get, Header, Query, Req, UseGuards } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger'
import type { Request } from 'express'
import { AuthService } from '../auth/auth.service'
import { directoryAuthorization } from '../auth/directory-authorization'
import { civilDateAndTime } from '../contract/civil-date-time'
import { BearerGuard } from '../shared/bearer.guard'
import { OrganizationDashboardResponseDto } from './organization-dashboard-response.dto'
import { OrganizationDashboardService } from './organization-dashboard.service'

// Sin AdminDirectoryGuard: la ruta no recibe identificadores y autoriza el caso de uso.
@ApiTags('organizations')
@ApiBearerAuth()
@UseGuards(BearerGuard)
@Controller('organization/dashboard')
export class OrganizationDashboardController {
  constructor(
    private readonly dashboard: OrganizationDashboardService,
    private readonly auth: AuthService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Consulta el Resumen del mes de la organización del administrador',
  })
  @ApiQuery({
    name: 'time_zone',
    type: String,
    required: true,
    example: 'Europe/Madrid',
    description:
      'Zona horaria IANA del cliente. Es el único parámetro admitido.',
  })
  @ApiOkResponse({
    type: OrganizationDashboardResponseDto,
    headers: {
      'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } },
    },
  })
  @ApiResponse({ status: 400, description: 'VALIDATION_FAILED' })
  @ApiResponse({ status: 401, description: 'UNAUTHENTICATED o INVALID_TOKEN' })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN o WEB_ORIGIN_NOT_ALLOWED',
  })
  @ApiResponse({
    status: 503,
    description: 'POSTGRES_API_UNAVAILABLE o SERVICE_UNAVAILABLE',
  })
  async getOrganizationDashboard(
    @Req() request: Request,
    @Query() query: Record<string, unknown>,
  ): Promise<OrganizationDashboardResponseDto> {
    const asOf = Date.now()
    const { email } = await this.auth.verifyAccessToken(
      directoryAuthorization(request),
    )
    const { date, timeZone } = civilDateAndTime(query, asOf)
    return this.dashboard.getOrganizationDashboard({
      actorEmail: email,
      today: date,
      timeZone,
    })
  }
}
