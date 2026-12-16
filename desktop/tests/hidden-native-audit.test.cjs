/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type -- Exercise the terminal audit without launching Electron. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { assertNoNativeAbort } = require('./helpers/hidden-native-audit.cjs')

function auditFile(t) {
  const directory = fs.mkdtempSync(path.join(__dirname, '.hidden-native-test-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  return path.join(directory, 'native.jsonl')
}

test('rejects a missing terminal audit after startup', (t) => {
  const audit = auditFile(t)
  assert.throws(() => assertNoNativeAbort(audit), /native audit is missing/)
})

test('rejects an empty terminal audit after startup', (t) => {
  const audit = auditFile(t)
  fs.writeFileSync(audit, '')
  assert.throws(() => assertNoNativeAbort(audit), /native audit is empty/)
})

test('requires both bootstrap and live assertion records, including after SIGKILL', (t) => {
  const audit = auditFile(t)
  fs.writeFileSync(audit, '{"event":"bootstrap"}\n')
  assert.throws(() => assertNoNativeAbort(audit), /missing required records: assert-hidden/)
  fs.writeFileSync(audit, '{"event":"assert-hidden"}\n')
  assert.throws(() => assertNoNativeAbort(audit), /missing required records: bootstrap/)
  fs.writeFileSync(audit, '{"event":"bootstrap"}\n{"event":"assert-hidden"}\n')
  assert.doesNotThrow(() => assertNoNativeAbort(audit))
})

test('allows incomplete evidence during startup failure and still reports a native abort', (t) => {
  const audit = auditFile(t)
  const afterStartupFailure = () => assertNoNativeAbort(audit, { allowIncomplete: true })
  assert.doesNotThrow(afterStartupFailure)
  fs.writeFileSync(audit, '')
  assert.doesNotThrow(afterStartupFailure)
  fs.writeFileSync(audit, '{"event":"abort","detail":"cannot install guards"}\n')
  assert.throws(afterStartupFailure, /cannot install guards/)
})

test('reports a native violation recorded after the final live assertion', (t) => {
  const audit = auditFile(t)
  fs.writeFileSync(
    audit,
    '{"event":"bootstrap"}\n{"event":"assert-hidden"}\n{"event":"window-before-quit"}\n'
  )
  assert.doesNotThrow(() => assertNoNativeAbort(audit))
  fs.appendFileSync(audit, '{"event":"abort","detail":"window visible/focused at quit"}\n')
  assert.throws(() => assertNoNativeAbort(audit), /window visible\/focused at quit/)
})
