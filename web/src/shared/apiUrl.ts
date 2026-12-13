// Base de la API. En desarrollo y en producción vale `/api`: el Worker y el proxy de Vite
// reenvían esa ruta al api-router en el mismo sitio, así que las cookies son de ese sitio.
const configuredBase = import.meta.env.VITE_API_BASE_URL || '/api'

export const apiBaseUrl: string = configuredBase.replace(/\/+$/, '')

export function apiUrl(path: string): string {
  return `${apiBaseUrl}${path}`
}
