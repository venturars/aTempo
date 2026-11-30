import { Controller, Get } from '@nestjs/common'
import {
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'
import { PersonRoleResponseDto } from './person-role-response.dto'
import { PersonRoleRecord } from './person-role.repository'
import { PersonRoleService } from './person-role.service'

@ApiTags('person-role')
@Controller('person-role')
export class PersonRoleController {
  constructor(private readonly personRoleService: PersonRoleService) {}

  @Get()
  @ApiOkResponse({ type: PersonRoleResponseDto, isArray: true })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async listPersonRoles(): Promise<PersonRoleResponseDto[]> {
    const personRoles = await this.personRoleService.retrieveAllPersonRoles()
    return personRoles.map(toPersonRoleResponse)
  }
}

function toPersonRoleResponse(
  personRole: PersonRoleRecord,
): PersonRoleResponseDto {
  return {
    person_id: personRole.person_id,
    role: personRole.role,
  }
}
