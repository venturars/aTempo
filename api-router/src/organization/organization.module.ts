import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { OrganizationDashboardController } from './organization-dashboard.controller'
import { OrganizationDashboardService } from './organization-dashboard.service'
import { OrganizationController } from './organization.controller'
import { OrganizationService } from './organization.service'

@Module({
  imports: [AuthModule],
  controllers: [OrganizationController, OrganizationDashboardController],
  providers: [OrganizationService, OrganizationDashboardService],
})
export class OrganizationModule {}
