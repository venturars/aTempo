export function usesHttpTransport(): boolean {
  return new URLSearchParams(globalThis.location?.search ?? '').get('apiTransport') === 'http'
}
