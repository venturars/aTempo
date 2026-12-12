import { execFile, type ExecFileOptions } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, test as base, type APIRequestContext } from '@playwright/test'

const run = promisify(execFile)

function composeOptions(): ExecFileOptions {
  // Compose exige este valor al leer el proyecto aunque el router arranque con --no-deps.
  return {
    cwd: resolve(__dirname, '../..'),
    env: { ...process.env, ATEMPO_POSTGRES_PASSWORD: randomUUID() }
  }
}

export const test = base.extend<object, { withCheckInRouter: typeof withCheckInRouter }>({
  withCheckInRouter: [
    // Playwright exige la desestructuración incluso cuando el fixture no usa otros fixtures.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const prepare = [
        'pnpm --dir ../sdk install --frozen-lockfile',
        'pnpm install --frozen-lockfile'
      ].join(' && ')
      await run(
        'docker',
        ['compose', 'run', '--rm', '--no-deps', 'api-router', 'sh', '-ec', prepare],
        composeOptions()
      )
      await use(withCheckInRouter)
    },
    { scope: 'worker', timeout: 600_000 }
  ]
})

async function withCheckInRouter(
  request: APIRequestContext,
  webOrigin: string,
  exercise: (url: string) => Promise<void>
): Promise<void> {
  const name = `atempo-check-in-${randomUUID()}`
  await run(
    'docker',
    [
      'compose',
      'run',
      '--detach',
      '--rm',
      '--no-deps',
      '--user',
      'node',
      '--name',
      name,
      '--publish',
      '127.0.0.1::3000',
      '-e',
      `ATEMPO_WEB_ORIGIN=${webOrigin}`,
      'api-router',
      'pnpm',
      'exec',
      'ts-node',
      '--transpile-only',
      // El alias de tsconfig.json carga la SDK del checkout también desde los módulos de Nest.
      '--require',
      'tsconfig-paths/register',
      'test/support/browser-check-in-server.ts'
    ],
    composeOptions()
  )
  try {
    const { stdout } = await run('docker', ['port', name, '3000/tcp'])
    const url = `http://${stdout.trim()}`
    const session = `${url}/sessions/session-2026-11-25`
    await expect
      .poll(
        async () => {
          const response = await request
            .get(session, { headers: { Authorization: 'Bearer teacher' } })
            .catch(() => undefined)
          return response?.status()
        },
        { timeout: 60_000 }
      )
      .toBe(200)
    await exercise(url)
  } finally {
    await run('docker', ['stop', '--timeout', '1', name])
  }
}
