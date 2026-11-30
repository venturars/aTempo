import { Module } from '@nestjs/common'
import { DataAccessPersonRepository } from '../postgres/person/data-access-person.repository'
import { MockPersonRepository } from '../postgres/person/mock-person.repository'
import { usesMock } from '../postgres/uses-mock'
import { PersonController } from './person.controller'
import { PersonRepository } from './person.repository'
import { PersonService } from './person.service'

function createPersonRepository(): PersonRepository {
  return usesMock()
    ? new MockPersonRepository()
    : new DataAccessPersonRepository()
}

@Module({
  controllers: [PersonController],
  providers: [
    PersonService,
    { provide: PersonRepository, useFactory: createPersonRepository },
  ],
})
export class PersonModule {}
