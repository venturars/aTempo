export function usesHttpTransport(): boolean {
  return new URLSearchParams(globalThis.location?.search ?? '').get('apiTransport') === 'http'
}

export function explicitlyUsesMockTransport(): boolean {
  const params = new URLSearchParams(globalThis.location?.search ?? '')
  return params.get('apiTransport') === 'mock' || (!usesHttpTransport() && params.has('apiFixture'))
}
