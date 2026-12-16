// Base de la API. En desarrollo y en producción vale `/api`: el Worker y el proxy de Vite
// reenvían esa ruta al api-router en el mismo sitio, así que las cookies son de ese sitio.
export let apiBaseUrl = '/api'

export function configureApiBaseUrl(configuredBase?: string): void {
  apiBaseUrl = (configuredBase || '/api').replace(/\/+$/, '')
}

export function apiUrl(path: string): string {
  return `${apiBaseUrl}${path}`
}
