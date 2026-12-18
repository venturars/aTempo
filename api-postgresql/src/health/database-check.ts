/**
 * Contrato para saber si la base responde. Lo implementan las clases de
 * src/postgres/health/. Si no responde, check() lanza.
 */
export abstract class DatabaseCheck {
  abstract check(): Promise<void>
}
