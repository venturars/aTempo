import {
  PersonRoleRecord,
  PersonRoleRepository,
} from '../../person-role/person-role.repository'
import { POSTGRES_MOCK_PERSON_ROLES } from '../postgres-mock'

/** Roles de prueba. */
export class MockPersonRoleRepository extends PersonRoleRepository {
  async retrieveAllPersonRoles(): Promise<PersonRoleRecord[]> {
    return POSTGRES_MOCK_PERSON_ROLES
  }
}
