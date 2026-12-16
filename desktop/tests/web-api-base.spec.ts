import { expect, test } from '@playwright/test'

type ObservedRequest = { url: string; credentials: RequestCredentials | undefined }

for (const scenario of [
  { name: 'default', origin: 'http://127.0.0.1:5193', api: 'http://127.0.0.1:5193/api' },
  { name: 'custom', origin: 'http://127.0.0.1:5194', api: 'http://127.0.0.1:5195/custom' }
]) {
  test(`Vite configures the ${scenario.name} API base for web requests`, async ({ page }) => {
    await page.addInitScript(() => {
      const observed = window as unknown as Window & { apiRequests: ObservedRequest[] }
      observed.apiRequests = []
      const originalFetch = window.fetch
      window.fetch = (input, init) => {
        const url =
          input instanceof Request ? input.url : new URL(input.toString(), location.href).href
        if (url.includes('/auth/')) {
          observed.apiRequests.push({
            url,
            credentials:
              init?.credentials ?? (input instanceof Request ? input.credentials : undefined)
          })
        }
        return originalFetch(input, init)
      }
    })
    await page.route(/\/auth\/(me|refresh)$/, async (route) => {
      await route.fulfill({
        status: 401,
        json: { code: 'INVALID_TOKEN' },
        headers: {
          'access-control-allow-origin': scenario.origin,
          'access-control-allow-credentials': 'true'
        }
      })
    })
    await page.goto(scenario.origin)
    await expect
      .poll(async () =>
        page.evaluate(
          () => (window as unknown as Window & { apiRequests: ObservedRequest[] }).apiRequests
        )
      )
      .toContainEqual({
        url: `${scenario.api}/auth/me`,
        credentials: 'include'
      })
  })
}
