import { Module } from '@nestjs/common'
import { DataAccessOrganizationRepository } from '../postgres/organization/data-access-organization.repository'
import { MockOrganizationRepository } from '../postgres/organization/mock-organization.repository'
import { usesMock } from '../postgres/uses-mock'
import { OrganizationController } from './organization.controller'
import { OrganizationRepository } from './organization.repository'
import { OrganizationService } from './organization.service'

function createOrganizationRepository(): OrganizationRepository {
  return usesMock()
    ? new MockOrganizationRepository()
    : new DataAccessOrganizationRepository()
}

@Module({
  controllers: [OrganizationController],
  providers: [
    OrganizationService,
    {
      provide: OrganizationRepository,
      useFactory: createOrganizationRepository,
    },
  ],
})
export class OrganizationModule {}
