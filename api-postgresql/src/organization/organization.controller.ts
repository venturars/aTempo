import { Controller, Get } from '@nestjs/common'
import {
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'
import { OrganizationResponseDto } from './organization-response.dto'
import { OrganizationRecord } from './organization.repository'
import { OrganizationService } from './organization.service'

@ApiTags('organization')
@Controller('organization')
export class OrganizationController {
  constructor(private readonly organizationService: OrganizationService) {}

  @Get()
  @ApiOkResponse({ type: OrganizationResponseDto, isArray: true })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async listOrganizations(): Promise<OrganizationResponseDto[]> {
    const organizations =
      await this.organizationService.retrieveAllOrganizations()
    return organizations.map(toOrganizationResponse)
  }
}

function toOrganizationResponse(
  organization: OrganizationRecord,
): OrganizationResponseDto {
  return {
    id: organization.id,
    name: organization.name,
    tax_id: organization.tax_id,
  }
}
