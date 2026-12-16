/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type -- Standalone Node test. */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { cleanupHiddenProfile } = require('./helpers/hidden-profile-cleanup.cjs')

const workspace = path.resolve(__dirname, '../..')
const testRoot = path.join(workspace, '.host-checks')
const token = '11111111-1111-4111-8111-111111111111'
const pid = 12345

function fixture(t) {
  fs.mkdirSync(testRoot, { recursive: true })
  const parent = fs.mkdtempSync(path.join(testRoot, 'cleanup-test-'))
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }))
  const directory = path.join(parent, 'atempo-hidden-owned')
  const profile = path.join(directory, 'user-data')
  fs.mkdirSync(profile, { recursive: true })
  fs.writeFileSync(path.join(profile, 'cookie'), 'test data')
  fs.writeFileSync(path.join(directory, 'ownership-token'), token)
  for (const name of ['native.jsonl', 'lifecycle.jsonl', 'failure']) {
    fs.writeFileSync(path.join(directory, name), 'audit')
  }
  fs.writeFileSync(
    path.join(directory, 'foreground.jsonl'),
    JSON.stringify({ event: 'exit-confirmed', detail: [pid] }) + '\n'
  )
  return { parent, directory, profile }
}

function run(directory, overrides = {}) {
  return cleanupHiddenProfile(
    workspace,
    directory,
    overrides.token ?? token,
    overrides.pid ?? pid,
    Object.hasOwn(overrides, 'watchdogExitCode') ? overrides.watchdogExitCode : 0,
    overrides.isAlive ?? (() => false)
  )
}

test('removes only the owned profile after both exits and preserves all audits', (t) => {
  const { directory, profile } = fixture(t)
  run(directory)
  assert.equal(fs.existsSync(profile), false)
  for (const name of ['native.jsonl', 'foreground.jsonl', 'lifecycle.jsonl', 'failure']) {
    assert.equal(fs.existsSync(path.join(directory, name)), true, name)
  }
})

test('keeps the profile when Electron or watchdog exit cannot be confirmed', (t) => {
  const { directory, profile } = fixture(t)
  for (const overrides of [
    { isAlive: () => true },
    { isAlive: () => undefined },
    {
      isAlive: () => {
        throw new Error('unknown state')
      }
    },
    { watchdogExitCode: 1 },
    { watchdogExitCode: -1 },
    { watchdogExitCode: null },
    { pid: 0 },
    { token: '22222222-2222-4222-8222-222222222222' }
  ]) {
    assert.throws(() => run(directory, overrides))
    assert.equal(fs.existsSync(profile), true)
    assert.equal(fs.readFileSync(path.join(directory, 'failure'), 'utf8'), 'audit')
  }
  fs.writeFileSync(path.join(directory, 'foreground.jsonl'), '{}\n')
  assert.throws(() => run(directory))
  assert.equal(fs.existsSync(profile), true)
})

test('rejects workspace root, outside directories, and symlinked evidence or profile', (t) => {
  const { parent, directory, profile } = fixture(t)
  assert.throws(() => run(workspace))
  assert.throws(() => run('/private/tmp'))
  const alias = path.join(parent, 'atempo-hidden-alias')
  fs.symlinkSync(directory, alias)
  assert.throws(() => run(alias))
  fs.rmSync(profile, { recursive: true })
  fs.symlinkSync(path.resolve(workspace, '..'), profile)
  assert.throws(() => run(directory))
  assert.equal(fs.lstatSync(profile).isSymbolicLink(), true)
})
