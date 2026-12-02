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

  async assignRole(personRole: PersonRoleRecord): Promise<PersonRoleRecord> {
    const assigned = await dataAccess.assignRole({
      personId: personRole.person_id,
      role: dataAccess.assertRoleName(personRole.role),
    })
    return assigned.personRole
  }

  async revokeRole(personRole: PersonRoleRecord): Promise<void> {
    await dataAccess.revokeRole({
      personId: personRole.person_id,
      role: dataAccess.assertRoleName(personRole.role),
    })
  }
}
