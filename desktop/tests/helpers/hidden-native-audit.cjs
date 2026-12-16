/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type -- The terminal audit is also tested without Electron. */
const fs = require('node:fs')

function assertNoNativeAbort(file) {
  if (!fs.existsSync(file)) return
  for (const line of fs.readFileSync(file, 'utf8').trim().split('\n')) {
    if (!line) continue
    const { event, detail } = JSON.parse(line)
    if (event === 'abort') throw new Error(`Hidden Electron violation: ${detail}`)
  }
}

module.exports = { assertNoNativeAbort }
