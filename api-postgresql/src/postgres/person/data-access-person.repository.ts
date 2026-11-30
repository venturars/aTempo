import * as dataAccess from '@atempo/data-access-postgres'
import { PersonRecord, PersonRepository } from '../../person/person.repository'
import { readStoredData } from '../read-stored-data'

/** Personas en PostgreSQL, a través de data-access/postgres. */
export class DataAccessPersonRepository extends PersonRepository {
  async retrieveAllPersons(): Promise<PersonRecord[]> {
    const { persons } = await readStoredData(() =>
      dataAccess.retrieveAllPersons(),
    )
    return persons
  }

  async retrievePersonById(id: string): Promise<PersonRecord | null> {
    const { person } = await readStoredData(() =>
      dataAccess.retrievePersonById({ id }),
    )
    return person
  }
}
