import { Body, Controller, Get, Post } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'
import { CreatePersonRoleDto } from './create-person-role.dto'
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

  @Post()
  @ApiCreatedResponse({ type: PersonRoleResponseDto })
  @ApiBadRequestResponse({
    description:
      'El cuerpo es inválido, person_id no es UUID o el rol no existe',
  })
  @ApiNotFoundResponse({ description: 'No existe la persona' })
  @ApiConflictResponse({
    description:
      'El rol es organization_admin, la persona ya lo tiene o se mezcla student con otro rol',
  })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async assign(
    @Body() body: CreatePersonRoleDto,
  ): Promise<PersonRoleResponseDto> {
    const personRole = await this.personRoleService.assignRole({
      person_id: body.person_id,
      role: body.role,
    })
    return toPersonRoleResponse(personRole)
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
