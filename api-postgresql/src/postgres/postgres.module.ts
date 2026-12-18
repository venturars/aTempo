import { Module } from '@nestjs/common'
import { PostgresConnection } from './postgres-connection'

@Module({
  providers: [PostgresConnection],
})
export class PostgresModule {}
