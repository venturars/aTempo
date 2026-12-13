// ATEMPO_PERSISTENCE=production exige los almacenes reales y apaga el mock del panel.
const REQUIRED_IN_PRODUCTION = [
  'API_POSTGRESQL_URL',
  'ATEMPO_ADMIN_STATE_TOKEN',
  'API_SQLITE_URL',
] as const

export function isProductionPersistence(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.ATEMPO_PERSISTENCE === 'production'
}

// Falla al arrancar y nombra la clave que falta, sin mostrar su valor.
export function requireProductionEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (!isProductionPersistence(env)) return
  const missing = REQUIRED_IN_PRODUCTION.filter((name) => !env[name]?.trim())
  if (missing.length > 0) {
    throw new Error(
      `Falta configuración obligatoria en producción: ${missing.join(', ')}.`,
    )
  }
}
