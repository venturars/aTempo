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
import { CreatePersonDto } from './create-person.dto'
import { PatchPersonDto } from './patch-person.dto'
import { PersonResponseDto } from './person-response.dto'
import { NewPerson, PersonChanges, PersonRecord } from './person.repository'
import { PersonService } from './person.service'

@ApiTags('person')
@Controller('person')
export class PersonController {
  constructor(private readonly personService: PersonService) {}

  @Get()
  @ApiOkResponse({ type: PersonResponseDto, isArray: true })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async listPersons(): Promise<PersonResponseDto[]> {
    const persons = await this.personService.retrieveAllPersons()
    return persons.map(toPersonResponse)
  }

  @Get(':id')
  @ApiOkResponse({ type: PersonResponseDto })
  @ApiBadRequestResponse({ description: 'El id no es un UUID' })
  @ApiNotFoundResponse({ description: 'No existe una persona con ese id' })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async getPerson(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PersonResponseDto> {
    const person = await this.personService.retrievePersonById(id)
    if (person === null) {
      throw new NotFoundException()
    }
    return toPersonResponse(person)
  }

  @Post()
  @ApiCreatedResponse({ type: PersonResponseDto })
  @ApiBadRequestResponse({
    description:
      'Falta un campo obligatorio, va vacío o birth_date no es AAAA-MM-DD',
  })
  @ApiConflictResponse({
    description: 'El email o el documento ya existen',
  })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async addPerson(@Body() body: CreatePersonDto): Promise<PersonResponseDto> {
    const person = await this.personService.addPerson(toNewPerson(body))
    return toPersonResponse(person)
  }

  @Patch(':id')
  @ApiOkResponse({ type: PersonResponseDto })
  @ApiBadRequestResponse({
    description:
      'El id no es un UUID, un obligatorio va vacío o es null, birth_date no es AAAA-MM-DD o el cuerpo no trae cambios',
  })
  @ApiNotFoundResponse({ description: 'No existe una persona con ese id' })
  @ApiConflictResponse({
    description: 'Otra persona usa ese email o documento',
  })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async modifyPerson(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PatchPersonDto,
  ): Promise<PersonResponseDto> {
    const person = await this.personService.modifyPerson(
      id,
      toPersonChanges(body),
    )
    return toPersonResponse(person)
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse({
    description: 'Borra la persona con sus roles y matrículas',
  })
  @ApiBadRequestResponse({ description: 'El id no es un UUID' })
  @ApiNotFoundResponse({ description: 'No existe una persona con ese id' })
  @ApiConflictResponse({
    description: 'Es organization_admin, o es teacher y está en algún curso',
  })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async removePerson(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.personService.removePerson(id)
  }
}

function toNewPerson(body: CreatePersonDto): NewPerson {
  return {
    identification_document: body.identification_document,
    email: body.email,
    first_name: body.first_name,
    last_name: body.last_name,
    birth_date: body.birth_date ?? null,
    phone: body.phone ?? null,
  }
}

// Solo viajan los campos que trae la petición; un null llega como null.
function toPersonChanges(body: PatchPersonDto): PersonChanges {
  return {
    ...(body.identification_document !== undefined
      ? { identification_document: body.identification_document }
      : {}),
    ...(body.email !== undefined ? { email: body.email } : {}),
    ...(body.first_name !== undefined ? { first_name: body.first_name } : {}),
    ...(body.last_name !== undefined ? { last_name: body.last_name } : {}),
    ...(body.birth_date !== undefined ? { birth_date: body.birth_date } : {}),
    ...(body.phone !== undefined ? { phone: body.phone } : {}),
  }
}

function toPersonResponse(person: PersonRecord): PersonResponseDto {
  return {
    id: person.id,
    identification_document: person.identification_document,
    email: person.email,
    first_name: person.first_name,
    last_name: person.last_name,
    birth_date: person.birth_date,
    phone: person.phone,
  }
}
