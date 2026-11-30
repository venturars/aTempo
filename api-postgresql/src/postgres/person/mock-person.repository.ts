import { PersonRecord, PersonRepository } from '../../person/person.repository'
import { POSTGRES_MOCK_PERSONS } from '../postgres-mock'

/** Personas de prueba. */
export class MockPersonRepository extends PersonRepository {
  async retrieveAllPersons(): Promise<PersonRecord[]> {
    return POSTGRES_MOCK_PERSONS
  }

  async retrievePersonById(id: string): Promise<PersonRecord | null> {
    return POSTGRES_MOCK_PERSONS.find((person) => person.id === id) ?? null
  }
}
