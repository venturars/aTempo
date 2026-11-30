import { Module } from '@nestjs/common'
import { DataAccessDatabaseCheck } from '../postgres/health/data-access-database-check'
import { MockDatabaseCheck } from '../postgres/health/mock-database-check'
import { usesMock } from '../postgres/uses-mock'
import { DatabaseCheck } from './database-check'
import { HealthController } from './health.controller'
import { HealthService } from './health.service'

function createDatabaseCheck(): DatabaseCheck {
  return usesMock() ? new MockDatabaseCheck() : new DataAccessDatabaseCheck()
}

@Module({
  controllers: [HealthController],
  providers: [
    HealthService,
    { provide: DatabaseCheck, useFactory: createDatabaseCheck },
  ],
})
export class HealthModule {}
