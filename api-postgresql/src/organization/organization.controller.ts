import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'
import { CreateOrganizationDto } from './create-organization.dto'
import { OrganizationResponseDto } from './organization-response.dto'
import {
  AdminRecord,
  NewOrganization,
  NewOrganizationAdmin,
  OrganizationChanges,
  OrganizationRecord,
  RegisteredOrganization,
} from './organization.repository'
import { OrganizationService } from './organization.service'
import { PatchOrganizationDto } from './patch-organization.dto'
import { RegisterOrganizationResponseDto } from './register-organization-response.dto'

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

  @Get(':id')
  @ApiOkResponse({ type: OrganizationResponseDto })
  @ApiBadRequestResponse({ description: 'El id no es un UUID' })
  @ApiNotFoundResponse({
    description: 'No existe una organización con ese id',
  })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async getOrganization(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OrganizationResponseDto> {
    const organization =
      await this.organizationService.retrieveOrganizationById(id)
    if (organization === null) {
      throw new NotFoundException()
    }
    return toOrganizationResponse(organization)
  }

  @Post()
  @ApiCreatedResponse({ type: RegisterOrganizationResponseDto })
  @ApiBadRequestResponse({
    description:
      'Falta un campo obligatorio, va vacío, birth_date no es AAAA-MM-DD, o admin falta, es null o no es un objeto',
  })
  @ApiConflictResponse({
    description:
      'El tax_id de la organización, o el documento o el email del administrador, ya existen',
  })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async addOrganization(
    @Body() body: CreateOrganizationDto,
  ): Promise<RegisterOrganizationResponseDto> {
    const registered = await this.organizationService.registerOrganization(
      toNewOrganization(body),
      toNewOrganizationAdmin(body),
    )
    return toRegisterOrganizationResponse(registered)
  }

  @Patch(':id')
  @ApiOkResponse({ type: OrganizationResponseDto })
  @ApiBadRequestResponse({
    description:
      'El id no es un UUID, un campo va vacío o es null, o el cuerpo no trae cambios',
  })
  @ApiNotFoundResponse({
    description: 'No existe una organización con ese id',
  })
  @ApiConflictResponse({
    description: 'Otra organización usa ese tax_id',
  })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async modifyOrganization(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PatchOrganizationDto,
  ): Promise<OrganizationResponseDto> {
    const organization = await this.organizationService.modifyOrganization(
      id,
      toOrganizationChanges(body),
    )
    return toOrganizationResponse(organization)
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse({
    description:
      'Borra la organización con sus cursos y matrículas; el administrador permanece',
  })
  @ApiBadRequestResponse({ description: 'El id no es un UUID' })
  @ApiNotFoundResponse({
    description: 'No existe una organización con ese id',
  })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async removeOrganization(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.organizationService.removeOrganization(id)
  }
}

function toNewOrganization(body: CreateOrganizationDto): NewOrganization {
  return { name: body.name, tax_id: body.tax_id }
}

function toNewOrganizationAdmin(
  body: CreateOrganizationDto,
): NewOrganizationAdmin {
  return {
    identification_document: body.admin.identification_document,
    email: body.admin.email,
    first_name: body.admin.first_name,
    last_name: body.admin.last_name,
    birth_date: body.admin.birth_date ?? null,
    phone: body.admin.phone ?? null,
  }
}

// Solo viajan los campos que trae la petición.
function toOrganizationChanges(
  body: PatchOrganizationDto,
): OrganizationChanges {
  return {
    ...(body.name !== undefined ? { name: body.name } : {}),
    ...(body.tax_id !== undefined ? { tax_id: body.tax_id } : {}),
  }
}

function toRegisterOrganizationResponse(
  registered: RegisteredOrganization,
): RegisterOrganizationResponseDto {
  return {
    organization: toOrganizationResponse(registered.organization),
    admin: toAdminResponse(registered.admin),
  }
}

function toAdminResponse(
  admin: AdminRecord,
): RegisterOrganizationResponseDto['admin'] {
  return {
    id: admin.id,
    identification_document: admin.identification_document,
    email: admin.email,
    first_name: admin.first_name,
    last_name: admin.last_name,
    birth_date: admin.birth_date,
    phone: admin.phone,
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
