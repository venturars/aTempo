import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'
import { PersonResponseDto } from './person-response.dto'
import { PersonRecord } from './person.repository'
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
