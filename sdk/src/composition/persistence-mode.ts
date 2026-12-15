// ATEMPO_PERSISTENCE elige los adaptadores. Sin variable, o con development, la SDK
// conserva los dobles en memoria de las pruebas; con production exige los almacenes.
export type PersistenceMode = 'development' | 'production'

export function readPersistenceMode(
  env: NodeJS.ProcessEnv = process.env,
): PersistenceMode {
  const value = env.ATEMPO_PERSISTENCE?.trim()
  if (value === undefined || value === '' || value === 'development') {
    return 'development'
  }
  if (value === 'production') return 'production'
  throw new Error(
    'ATEMPO_PERSISTENCE admite solo «development» o «production».',
  )
}

type ProductionPersistenceInput = {
  readonly adminState?: unknown
  readonly teacherSessionRepository?: unknown
  readonly readSqliteApiUrl?: () => string | undefined
}

// Falla al arrancar y nombra la clave que falta, sin mostrar su valor.
export function assertProductionPersistence(
  input: ProductionPersistenceInput,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (input.adminState === undefined) {
    throw new Error(
      'Falta la persistencia del directorio: configura API_POSTGRESQL_URL y ATEMPO_ADMIN_STATE_TOKEN.',
    )
  }
  const sqliteUrl = input.readSqliteApiUrl?.() ?? env.API_SQLITE_URL
  if (input.teacherSessionRepository === undefined && !sqliteUrl?.trim()) {
    throw new Error(
      'Falta la persistencia de sesiones y asistencias: configura API_SQLITE_URL.',
    )
  }
}
