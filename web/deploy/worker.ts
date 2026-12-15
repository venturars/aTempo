// Worker único bajo *.workers.dev: sirve el estático de la web y reenvía /api al api-router de la VM.
// Así web y API comparten sitio y las cookies con SameSite=Lax llegan en todas las peticiones.

interface WorkerEnvironment {
  ASSETS: Fetcher
  // Origen HTTPS del api-router en la VM, guardado como secreto del Worker.
  ATEMPO_API_ORIGIN?: string
  // Nombre anterior, conservado para no romper despliegues ya publicados.
  API_ORIGIN?: string
}

const apiPrefix = '/api'

export default {
  async fetch(request: Request, environment: WorkerEnvironment): Promise<Response> {
    const url = new URL(request.url)
    if (isApiPath(url.pathname)) {
      const apiOrigin = environment.ATEMPO_API_ORIGIN?.trim() || environment.API_ORIGIN?.trim()
      // Sin origen no hay a dónde reenviar: se responde el mismo error que una API caída.
      if (!apiOrigin) return apiUnavailable()
      return forwardToApi(request, url, apiOrigin)
    }
    return environment.ASSETS.fetch(request)
  }
}

function apiUnavailable(): Response {
  return Response.json({ code: 'API_PROXY_UNAVAILABLE' }, { status: 502 })
}

function isApiPath(pathname: string): boolean {
  return pathname === apiPrefix || pathname.startsWith(`${apiPrefix}/`)
}

async function forwardToApi(request: Request, url: URL, apiOrigin: string): Promise<Response> {
  const target = new URL(url.pathname.slice(apiPrefix.length) || '/', apiOrigin)
  target.search = url.search

  // El api-router decide Secure en las cookies por X-Forwarded-Proto; el Worker siempre atiende HTTPS.
  const headers = new Headers(request.headers)
  headers.delete('host')
  headers.set('X-Forwarded-Proto', 'https')
  headers.set('X-Forwarded-Host', url.host)

  try {
    return await fetch(
      new Request(target, {
        method: request.method,
        headers,
        body: request.body,
        redirect: 'manual'
      })
    )
  } catch {
    // No se devuelve el destino ni el error interno: solo que la API no responde.
    return apiUnavailable()
  }
}
