import { DatabaseCheck } from '../../health/database-check'

/** Con datos de prueba no hay base que comprobar. */
export class MockDatabaseCheck extends DatabaseCheck {
  async check(): Promise<void> {}
}
