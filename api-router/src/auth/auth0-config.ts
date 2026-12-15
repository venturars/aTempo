import { ServiceUnavailableException } from '@nestjs/common'

// Tiempo máximo de cada petición a Auth0.
export const auth0RequestTimeoutMs = 10_000

export type Auth0Config = {
  issuer: string
  clientId: string
  clientSecret: string
  audience: string
}

export function readAuth0Config(): Auth0Config {
  const domain = process.env.AUTH0_DOMAIN?.trim()
  const clientId = process.env.AUTH0_CLIENT_ID?.trim()
  const clientSecret = process.env.AUTH0_CLIENT_SECRET?.trim()
  const audience = process.env.AUTH0_AUDIENCE?.trim()

  if (!domain || !clientId || !clientSecret || !audience) {
    throw notConfigured()
  }

  return { issuer: readIssuer(domain), clientId, clientSecret, audience }
}

// El dominio solo puede ser un host HTTPS: sin usuario, ruta, consulta ni ancla.
function readIssuer(domain: string): string {
  let tenantUrl: URL
  try {
    tenantUrl = new URL(
      domain.startsWith('https://') ? domain : `https://${domain}`,
    )
  } catch {
    throw notConfigured()
  }
  if (
    tenantUrl.protocol !== 'https:' ||
    tenantUrl.username !== '' ||
    tenantUrl.password !== '' ||
    tenantUrl.pathname !== '/' ||
    tenantUrl.search !== '' ||
    tenantUrl.hash !== ''
  ) {
    throw notConfigured()
  }

  return `${tenantUrl.origin}/`
}

function notConfigured(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'AUTH_PROVIDER_NOT_CONFIGURED',
  })
}
