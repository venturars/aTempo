import { closePool } from '@atempo/data-access-postgres'
import { Injectable, OnModuleDestroy } from '@nestjs/common'

/** Cierra las conexiones de data-access/postgres al cerrar la aplicación. */
@Injectable()
export class PostgresConnection implements OnModuleDestroy {
  async onModuleDestroy(): Promise<void> {
    await closePool()
  }
}
