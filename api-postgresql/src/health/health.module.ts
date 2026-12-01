import { Module } from '@nestjs/common'
import { DataAccessDatabaseCheck } from '../postgres/health/data-access-database-check'
import { DatabaseCheck } from './database-check'
import { HealthController } from './health.controller'
import { HealthService } from './health.service'

@Module({
  controllers: [HealthController],
  providers: [
    HealthService,
    { provide: DatabaseCheck, useClass: DataAccessDatabaseCheck },
  ],
})
export class HealthModule {}
