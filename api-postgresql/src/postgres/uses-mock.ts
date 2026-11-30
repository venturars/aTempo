/** Se usan datos de prueba cuando no hay conexión PostgreSQL configurada. */
export function usesMock(): boolean {
  if (process.env.POSTGRES_MOCK === '1') return true
  const connectionString = process.env.DATABASE_URL
  return connectionString === undefined || connectionString.trim() === ''
}
