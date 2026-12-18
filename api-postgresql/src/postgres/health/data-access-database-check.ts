import * as dataAccess from '@atempo/data-access-postgres'
import { DatabaseCheck } from '../../health/database-check'

/** Pregunta a PostgreSQL a través de data-access/postgres. */
export class DataAccessDatabaseCheck extends DatabaseCheck {
  async check(): Promise<void> {
    await dataAccess.check()
  }
}
