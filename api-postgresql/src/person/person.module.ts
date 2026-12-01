import { Module } from '@nestjs/common'
import { DataAccessPersonRepository } from '../postgres/person/data-access-person.repository'
import { PersonController } from './person.controller'
import { PersonRepository } from './person.repository'
import { PersonService } from './person.service'

@Module({
  controllers: [PersonController],
  providers: [
    PersonService,
    { provide: PersonRepository, useClass: DataAccessPersonRepository },
  ],
})
export class PersonModule {}
