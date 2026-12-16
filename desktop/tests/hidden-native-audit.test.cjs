/* eslint-disable @typescript-eslint/no-require-imports -- Exercise the terminal audit without launching Electron. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { assertNoNativeAbort } = require('./helpers/hidden-native-audit.cjs')

test('reports a native violation recorded after the final live assertion', (t) => {
  const directory = fs.mkdtempSync(path.join(__dirname, '.hidden-native-test-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const audit = path.join(directory, 'native.jsonl')

  assert.doesNotThrow(() => assertNoNativeAbort(audit))
  fs.writeFileSync(audit, '{"event":"assert-hidden"}\n{"event":"window-before-quit"}\n')
  assert.doesNotThrow(() => assertNoNativeAbort(audit))
  fs.appendFileSync(audit, '{"event":"abort","detail":"window visible/focused at quit"}\n')
  assert.throws(() => assertNoNativeAbort(audit), /window visible\/focused at quit/)
})
