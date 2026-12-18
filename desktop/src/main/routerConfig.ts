export function resolveConfiguredRouterUrl(
  packagedUrl: string,
  environmentUrl: string | undefined,
  isPackaged: boolean
): string {
  const configuredUrl = isPackaged ? packagedUrl : (environmentUrl ?? packagedUrl)
  if (configuredUrl === '') throw new Error('AUTH_NOT_CONFIGURED')

  let url: URL
  try {
    url = new URL(configuredUrl)
  } catch {
    throw new Error('AUTH_ROUTER_URL_UNSAFE')
  }

  const isLoopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)
  if (
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback && !isPackaged))
  ) {
    throw new Error('AUTH_ROUTER_URL_UNSAFE')
  }

  return url.toString().replace(/\/$/, '')
}
