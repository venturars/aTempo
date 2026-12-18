import { Controller, Get, ServiceUnavailableException } from '@nestjs/common'
import {
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'
import { HealthResponseDto } from './health-response.dto'
import { HealthService } from './health.service'

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  @ApiOkResponse({ type: HealthResponseDto })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async getHealth(): Promise<HealthResponseDto> {
    if (!(await this.healthService.databaseResponds())) {
      throw new ServiceUnavailableException({
        status: 'error',
        postgres: 'error',
      })
    }

    return { status: 'ok', postgres: 'ok' }
  }
}
