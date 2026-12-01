import { Injectable } from '@nestjs/common'
import {
  OrganizationRecord,
  OrganizationRepository,
} from './organization.repository'

@Injectable()
export class OrganizationService {
  constructor(private readonly organizations: OrganizationRepository) {}

  retrieveAllOrganizations(): Promise<OrganizationRecord[]> {
    return this.organizations.retrieveAllOrganizations()
  }
}
