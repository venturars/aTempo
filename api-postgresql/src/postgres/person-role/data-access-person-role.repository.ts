import * as dataAccess from '@atempo/data-access-postgres'
import {
  PersonRoleRecord,
  PersonRoleRepository,
} from '../../person-role/person-role.repository'
import { readStoredData } from '../read-stored-data'

/** Roles en PostgreSQL, a través de data-access/postgres. */
export class DataAccessPersonRoleRepository extends PersonRoleRepository {
  async retrieveAllPersonRoles(): Promise<PersonRoleRecord[]> {
    const { personRoles } = await readStoredData(() =>
      dataAccess.retrieveAllPersonRoles(),
    )
    return personRoles
  }
}
