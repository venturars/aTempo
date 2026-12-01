import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  // Estas pruebas necesitan la web servida: van con playwright.admin.config.ts.
  testIgnore: /(admin-web|web-(invite|auth0|language|student))\.spec\.ts/,
  tsconfig: './tsconfig.playwright.json',
  snapshotPathTemplate: '{testDir}/snapshots/{arg}{ext}',
  workers: 1,
  reporter: 'line'
})
