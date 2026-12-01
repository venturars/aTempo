import { Injectable } from '@nestjs/common'
import { PersonRecord, PersonRepository } from './person.repository'

@Injectable()
export class PersonService {
  constructor(private readonly persons: PersonRepository) {}

  retrieveAllPersons(): Promise<PersonRecord[]> {
    return this.persons.retrieveAllPersons()
  }

  retrievePersonById(id: string): Promise<PersonRecord | null> {
    return this.persons.retrievePersonById(id)
  }
}
