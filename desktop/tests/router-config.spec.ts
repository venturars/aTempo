import { expect, test } from '@playwright/test'
import { resolveConfiguredRouterUrl } from '../src/main/routerConfig'

test('installed app uses the configured router without a graphical session environment', () => {
  expect(resolveConfiguredRouterUrl('https://router.example.test/', undefined, true)).toBe(
    'https://router.example.test'
  )
  expect(
    resolveConfiguredRouterUrl('https://router.example.test', 'https://other.example.test', true)
  ).toBe('https://router.example.test')
})

test('development override and package configuration both require a safe router URL', () => {
  expect(resolveConfiguredRouterUrl('', 'http://127.0.0.1:3000', false)).toBe(
    'http://127.0.0.1:3000'
  )
  expect(() => resolveConfiguredRouterUrl('', undefined, true)).toThrow('AUTH_NOT_CONFIGURED')
  for (const unsafe of ['http://example.test', 'https://user:pass@example.test', 'invalid']) {
    expect(() => resolveConfiguredRouterUrl(unsafe, undefined, true)).toThrow(
      'AUTH_ROUTER_URL_UNSAFE'
    )
    expect(() => resolveConfiguredRouterUrl('', unsafe, false)).toThrow('AUTH_ROUTER_URL_UNSAFE')
  }
  expect(() => resolveConfiguredRouterUrl('http://127.0.0.1:3000', undefined, true)).toThrow(
    'AUTH_ROUTER_URL_UNSAFE'
  )
})
