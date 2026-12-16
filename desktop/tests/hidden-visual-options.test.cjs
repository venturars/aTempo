/* eslint-disable @typescript-eslint/no-require-imports -- Exercise the CommonJS visual launcher. */
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { test } = require('node:test')
const { runInNewContext } = require('node:vm')

const launcher = readFileSync(require.resolve('./helpers/run-guarded-visual.cjs'), 'utf8')

test('rejects interactive modes before starting Playwright', () => {
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- Mock the CommonJS loader.
  const load = (id) => {
    if (id === 'node:child_process') {
      return { spawnSync: () => assert.fail('Playwright should not start') }
    }
    return require(id)
  }
  load.resolve = require.resolve

  for (const { args, env = {} } of [
    { args: ['--ui'] },
    { args: ['--ui-host', 'localhost'] },
    { args: ['--ui-port=0'] },
    { args: [], env: { PWTEST_WATCH: '1' } }
  ]) {
    assert.throws(
      () =>
        runInNewContext(launcher, {
          require: load,
          process: { argv: ['node', 'run-guarded-visual.cjs', ...args], env }
        }),
      /The visual run requires its guarded config/,
      JSON.stringify({ args, env })
    )
  }
})
