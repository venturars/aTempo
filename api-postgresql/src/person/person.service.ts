import { Injectable } from '@nestjs/common'
import {
  NewPerson,
  PersonChanges,
  PersonRecord,
  PersonRepository,
} from './person.repository'

@Injectable()
export class PersonService {
  constructor(private readonly persons: PersonRepository) {}

  retrieveAllPersons(): Promise<PersonRecord[]> {
    return this.persons.retrieveAllPersons()
  }

  retrievePersonById(id: string): Promise<PersonRecord | null> {
    return this.persons.retrievePersonById(id)
  }

  addPerson(person: NewPerson): Promise<PersonRecord> {
    return this.persons.addPerson(person)
  }

  modifyPerson(id: string, changes: PersonChanges): Promise<PersonRecord> {
    return this.persons.modifyPerson(id, changes)
  }

  removePerson(id: string): Promise<void> {
    return this.persons.removePerson(id)
  }
}
