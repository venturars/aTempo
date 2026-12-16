// ATEMPO_PERSISTENCE=production exige los almacenes reales y apaga el mock del panel.
const REQUIRED_IN_PRODUCTION = [
  'API_POSTGRESQL_URL',
  'ATEMPO_ADMIN_STATE_TOKEN',
  'API_SQLITE_URL',
  'ATEMPO_SQLITE_SERVICE_TOKEN',
  'ATEMPO_WEB_ORIGIN',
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
  // El origen de la web fija CORS y las cookies: en producción tiene que ser HTTPS.
  if (!(env.ATEMPO_WEB_ORIGIN ?? '').trim().startsWith('https://')) {
    throw new Error(
      'ATEMPO_WEB_ORIGIN debe empezar por https:// en producción.',
    )
  }
}
