/* eslint-disable @typescript-eslint/no-require-imports -- Exercise the CommonJS visual launcher. */
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { test } = require('node:test')
const { runInNewContext } = require('node:vm')

const launcher = readFileSync(require.resolve('./helpers/run-guarded-visual.cjs'), 'utf8')

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- Run with a mocked Playwright process.
function runLauncher(args, env, spawnSync = () => assert.fail('Playwright should not start')) {
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- Mock the CommonJS loader.
  const load = (id) => {
    if (id === 'node:child_process') return { spawnSync }
    return require(id)
  }
  load.resolve = require.resolve

  runInNewContext(launcher, {
    require: load,
    process: { argv: ['node', 'run-guarded-visual.cjs', ...args], env }
  })
}

test('rejects interactive modes before starting Playwright', () => {
  for (const { args, env = {} } of [
    { args: ['--ui'] },
    { args: ['--ui-host', 'localhost'] },
    { args: ['--ui-port=0'] },
    { args: [], env: { PWTEST_WATCH: '1' } }
  ]) {
    assert.throws(
      () => runLauncher(args, env),
      /The visual run requires its guarded config/,
      JSON.stringify({ args, env })
    )
  }
})

test('rejects enabled debugging from Playwright or its npm fallbacks', () => {
  for (const env of [
    { PWDEBUG: '1', npm_config_pwdebug: 'false' },
    { PWDEBUG: 'console' },
    { npm_config_pwdebug: '1', npm_package_config_pwdebug: '0' },
    { npm_package_config_pwdebug: '1' }
  ]) {
    assert.throws(
      () => runLauncher([], env),
      /The visual run requires its guarded config/,
      JSON.stringify(env)
    )
  }
})

test('starts Playwright when the effective debug value disables debugging', (t) => {
  const environments = [
    {},
    { PWDEBUG: '', npm_config_pwdebug: '1', npm_package_config_pwdebug: '1' },
    { PWDEBUG: '0', npm_config_pwdebug: '1' },
    { PWDEBUG: 'false', npm_package_config_pwdebug: '1' },
    { npm_config_pwdebug: 'false', npm_package_config_pwdebug: '1' },
    { npm_package_config_pwdebug: '0' }
  ]
  const launch = t.mock.fn(() => ({ status: 0 }))
  for (const [index, env] of environments.entries()) {
    runLauncher([], env, launch)
    assert.equal(launch.mock.callCount(), index + 1, JSON.stringify(env))
  }
})
