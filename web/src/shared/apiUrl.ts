// Base de la API. En desarrollo y en producción vale `/api`: el Worker y el proxy de Vite
// reenvían esa ruta al api-router en el mismo sitio, así que las cookies son de ese sitio.
function normalizedBase(configuredBase?: string): string {
  return (configuredBase || '/api').replace(/\/+$/, '')
}

const nodeBase = (globalThis as { process?: { env?: { VITE_API_BASE_URL?: string } } }).process?.env
  ?.VITE_API_BASE_URL

export let apiBaseUrl = normalizedBase(nodeBase)

export function configureApiBaseUrl(configuredBase?: string): void {
  apiBaseUrl = normalizedBase(configuredBase)
}

export function apiUrl(path: string): string {
  return `${apiBaseUrl}${path}`
}
