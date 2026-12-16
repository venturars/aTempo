/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type -- The terminal audit is also tested without Electron. */
const fs = require('node:fs')

function assertNoNativeAbort(file, { allowIncomplete = false } = {}) {
  let audit
  try {
    audit = fs.readFileSync(file, 'utf8').trim()
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    if (allowIncomplete) return
    throw new Error(`Hidden Electron native audit is missing: ${file}`, { cause: error })
  }
  if (!audit && !allowIncomplete) throw new Error(`Hidden Electron native audit is empty: ${file}`)

  const recorded = new Set()
  for (const line of audit.split('\n')) {
    if (!line) continue
    const { event, detail } = JSON.parse(line)
    if (event === 'abort') throw new Error(`Hidden Electron violation: ${detail}`)
    recorded.add(event)
  }
  if (allowIncomplete) return

  const missing = ['bootstrap', 'assert-hidden'].filter((event) => !recorded.has(event))
  if (missing.length)
    throw new Error(
      `Hidden Electron native audit is missing required records: ${missing.join(', ')}`
    )
}

module.exports = { assertNoNativeAbort }
