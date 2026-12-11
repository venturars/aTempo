import * as dataAccess from '@atempo/data-access-postgres'
import {
  NewOrganization,
  NewOrganizationAdmin,
  OrganizationChanges,
  OrganizationRecord,
  OrganizationRepository,
  RegisteredOrganization,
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

  async retrieveOrganizationById(
    id: string,
  ): Promise<OrganizationRecord | null> {
    const { organization } = await readStoredData(() =>
      dataAccess.retrieveOrganizationById({ id }),
    )
    return organization
  }

  async registerOrganization(
    newOrganization: NewOrganization,
    newAdmin: NewOrganizationAdmin,
  ): Promise<RegisteredOrganization> {
    const { organization, admin } = await dataAccess.registerOrganization({
      organization: newOrganization,
      admin: newAdmin,
    })
    return { organization, admin }
  }

  async modifyOrganization(
    id: string,
    changes: OrganizationChanges,
  ): Promise<OrganizationRecord> {
    const { organization } = await dataAccess.modifyOrganization({
      id,
      changes,
    })
    return organization
  }

  async removeOrganization(id: string): Promise<void> {
    await dataAccess.removeOrganization({ id })
  }
}
