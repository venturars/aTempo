import {
  OrganizationRecord,
  OrganizationRepository,
} from '../../organization/organization.repository'
import { POSTGRES_MOCK_ORGANIZATIONS } from '../postgres-mock'

/** Organizaciones de prueba. */
export class MockOrganizationRepository extends OrganizationRepository {
  async retrieveAllOrganizations(): Promise<OrganizationRecord[]> {
    return POSTGRES_MOCK_ORGANIZATIONS
  }
}
