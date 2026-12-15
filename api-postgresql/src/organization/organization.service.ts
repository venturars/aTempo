import { Injectable } from '@nestjs/common'
import {
  NewOrganization,
  NewOrganizationAdmin,
  OrganizationChanges,
  OrganizationRecord,
  OrganizationRepository,
  RegisteredOrganization,
} from './organization.repository'

@Injectable()
export class OrganizationService {
  constructor(private readonly organizations: OrganizationRepository) {}

  retrieveAllOrganizations(): Promise<OrganizationRecord[]> {
    return this.organizations.retrieveAllOrganizations()
  }

  retrieveOrganizationById(id: string): Promise<OrganizationRecord | null> {
    return this.organizations.retrieveOrganizationById(id)
  }

  registerOrganization(
    organization: NewOrganization,
    admin: NewOrganizationAdmin,
  ): Promise<RegisteredOrganization> {
    return this.organizations.registerOrganization(organization, admin)
  }

  modifyOrganization(
    id: string,
    changes: OrganizationChanges,
  ): Promise<OrganizationRecord> {
    return this.organizations.modifyOrganization(id, changes)
  }

  removeOrganization(id: string): Promise<void> {
    return this.organizations.removeOrganization(id)
  }
}
