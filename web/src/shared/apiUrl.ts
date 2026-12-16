// Base de la API. En desarrollo y en producción vale `/api`: el Worker y el proxy de Vite
// reenvían esa ruta al api-router en el mismo sitio, así que las cookies son de ese sitio.
declare const __ATEMPO_API_BASE_URL__: string | undefined

const nodeBase = (globalThis as { process?: { env?: { VITE_API_BASE_URL?: string } } }).process?.env
  ?.VITE_API_BASE_URL
const configuredBase =
  (typeof __ATEMPO_API_BASE_URL__ !== 'undefined' ? __ATEMPO_API_BASE_URL__ : nodeBase) || '/api'

export const apiBaseUrl: string = configuredBase.replace(/\/+$/, '')

export function apiUrl(path: string): string {
  return `${apiBaseUrl}${path}`
}
