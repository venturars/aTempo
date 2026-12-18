import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  testMatch:
    /(admin-(store|web|electron-http)|web-(api-base|invite|auth0|language|password|student-history-filters|student-session|student|history-filters|session-lan)|list-pagination|capture-student-history-filters)\.spec\.ts/,
  tsconfig: './tsconfig.playwright.json',
  snapshotPathTemplate: '{testDir}/snapshots/{arg}{ext}',
  workers: 1,
  reporter: 'line',
  use: {
    baseURL: 'http://127.0.0.1:5193',
    headless: true,
    trace: 'retain-on-failure',
    locale: 'es-ES',
    timezoneId: 'Europe/Madrid'
  },
  webServer: [
    {
      command: 'pnpm dev --host 127.0.0.1 --port 5193 --strictPort',
      cwd: '../web',
      url: 'http://127.0.0.1:5193',
      reuseExistingServer: false,
      // Si el puerto está ocupado, Vite falla al instante en lugar de elegir otro
      // y dejar a Playwright esperando un servidor que nunca llega
      timeout: 30_000,
      // Playwright merges env with the parent; undefined removes the variable for this server.
      env: { VITE_API_BASE_URL: undefined as unknown as string }
    },
    {
      command: 'pnpm dev --host 127.0.0.1 --port 5194 --strictPort',
      cwd: '../web',
      url: 'http://127.0.0.1:5194',
      reuseExistingServer: false,
      timeout: 30_000,
      env: { VITE_API_BASE_URL: 'http://127.0.0.1:5195/custom///' }
    }
  ]
})
