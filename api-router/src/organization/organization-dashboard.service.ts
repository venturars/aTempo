import { Inject, Injectable, Logger } from '@nestjs/common'
import type { AppError, GetOrganizationDashboardInput, Sdk } from 'atempo-sdk'
import { ContractException } from '../contract/contract-exception'
import { mapAppError } from '../contract/map-app-error'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { OrganizationDashboardResponseDto } from './organization-dashboard-response.dto'

@Injectable()
export class OrganizationDashboardService {
  private readonly logger = new Logger(OrganizationDashboardService.name)

  constructor(@Inject(ATEMPO_SDK) private readonly sdk: Sdk) {}

  async getOrganizationDashboard(
    input: GetOrganizationDashboardInput,
  ): Promise<OrganizationDashboardResponseDto> {
    const result = await this.sdk.getOrganizationDashboard(input)
    if (result.ok) return result.value
    throw this.mapDashboardError(result.error)
  }

  // Los `reason` SQLITE_* son de api-sqlite; el resto viene del directorio.
  private mapDashboardError(error: AppError): ContractException {
    if (!error.reason?.startsWith('SQLITE_')) return mapAppError(error)

    this.logger.error(`${error.code} en api-sqlite (${error.reason})`)
    return new ContractException(
      503,
      'Service Unavailable',
      'SERVICE_UNAVAILABLE',
      error.message,
    )
  }
}
