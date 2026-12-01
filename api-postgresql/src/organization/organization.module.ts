import { Module } from '@nestjs/common'
import { DataAccessOrganizationRepository } from '../postgres/organization/data-access-organization.repository'
import { OrganizationController } from './organization.controller'
import { OrganizationRepository } from './organization.repository'
import { OrganizationService } from './organization.service'

@Module({
  controllers: [OrganizationController],
  providers: [
    OrganizationService,
    {
      provide: OrganizationRepository,
      useClass: DataAccessOrganizationRepository,
    },
  ],
})
export class OrganizationModule {}
