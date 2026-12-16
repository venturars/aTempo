import { defineConfig } from '@playwright/test'
import desktopConfig, { desktopTestIgnore } from './playwright.config'

const hiddenSmokeSpec = '**/hidden-electron.spec.ts'

export default defineConfig(desktopConfig, {
  workers: 1,
  retries: 0,
  maxFailures: 1,
  projects: [
    { name: 'hidden-smoke', testMatch: hiddenSmokeSpec },
    {
      name: 'visual',
      dependencies: ['hidden-smoke'],
      testIgnore: [...desktopTestIgnore, '**/hidden-*.test.cjs', hiddenSmokeSpec]
    }
  ]
})
