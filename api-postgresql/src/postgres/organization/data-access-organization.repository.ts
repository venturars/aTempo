import * as dataAccess from '@atempo/data-access-postgres'
import {
  OrganizationRecord,
  OrganizationRepository,
} from '../../organization/organization.repository'
import { readStoredData } from '../read-stored-data'

/** Organizaciones en PostgreSQL, a través de data-access/postgres. */
export class DataAccessOrganizationRepository extends OrganizationRepository {
  async retrieveAllOrganizations(): Promise<OrganizationRecord[]> {
    const { organizations } = await readStoredData(() =>
      dataAccess.retrieveAllOrganizations(),
    )
    return organizations
  }
}
