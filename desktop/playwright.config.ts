import { defineConfig } from '@playwright/test'
import adminConfig from './playwright.admin.config'

// Las pruebas de la web necesitan el servidor que arranca playwright.admin.config.ts.
export const desktopTestIgnore = [
  ...[adminConfig.testMatch ?? []].flat(),
  '**/capture-student-justifications-pr.spec.ts',
  '**/hidden-*.test.cjs'
]

export default defineConfig({
  testDir: './tests',
  testIgnore: desktopTestIgnore,
  tsconfig: './tsconfig.playwright.json',
  snapshotPathTemplate: '{testDir}/snapshots/{arg}{ext}',
  workers: 1,
  reporter: 'line'
})
