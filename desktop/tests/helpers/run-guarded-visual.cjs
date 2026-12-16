/* eslint-disable @typescript-eslint/no-require-imports -- Guard the Playwright CLI before it loads any tests. */
const { spawnSync } = require('node:child_process')
const { parseArgs } = require('node:util')

const args = process.argv.slice(2)
// Playwright uses the first defined value, including an explicit empty override.
const debugMode =
  process.env.PWDEBUG ?? process.env.npm_config_pwdebug ?? process.env.npm_package_config_pwdebug
const { values } = parseArgs({
  args,
  strict: false,
  allowPositionals: true,
  options: {
    config: { type: 'string', short: 'c' },
    workers: { type: 'string', short: 'j', multiple: true },
    retries: { type: 'string', multiple: true },
    'max-failures': { type: 'string', multiple: true },
    'no-deps': { type: 'boolean' },
    ui: { type: 'boolean' },
    'ui-host': { type: 'string' },
    'ui-port': { type: 'string' },
    debug: { type: 'boolean' },
    headed: { type: 'boolean' }
  }
})

if (
  values.config !== undefined ||
  values['no-deps'] ||
  values.ui ||
  values['ui-host'] !== undefined ||
  values['ui-port'] !== undefined ||
  process.env.PWTEST_WATCH ||
  values.debug ||
  values.headed ||
  (debugMode && debugMode !== '0' && debugMode !== 'false') ||
  values.workers?.some((workers) => workers !== '1') ||
  values.retries?.some((retries) => retries !== '0') ||
  values['max-failures']?.some((failures) => failures !== '1')
) {
  throw new Error('The visual run requires its guarded config, dependencies, and fail-fast worker')
}

const result = spawnSync(
  process.execPath,
  [
    require.resolve('@playwright/test/cli'),
    'test',
    '--config',
    'playwright.visual.config.ts',
    ...args
  ],
  { stdio: 'inherit' }
)
if (result.error) throw result.error
process.exitCode = result.status ?? 1
