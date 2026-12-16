/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type -- The terminal audit is also tested without Electron. */
const fs = require('node:fs')

function assertNativeShutdown(file, shutdown = 'graceful') {
  const allowIncomplete = shutdown === 'startup-failure'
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
  let quitCode
  for (const line of audit.split('\n')) {
    if (!line) continue
    const { event, detail } = JSON.parse(line)
    if (event === 'abort') throw new Error(`Hidden Electron violation: ${detail}`)
    if (event === 'quit') quitCode = detail
    recorded.add(event)
  }
  if (allowIncomplete) return

  const requiredEvents = ['bootstrap', 'assert-hidden']
  if (shutdown === 'graceful') requiredEvents.push('quit')
  const missing = requiredEvents.filter((event) => !recorded.has(event))
  if (missing.length)
    throw new Error(
      `Hidden Electron native audit is missing required records: ${missing.join(', ')}`
    )
  if (shutdown === 'graceful' && quitCode !== 0)
    throw new Error(`Hidden Electron native quit reported exit code ${quitCode}`)
}

module.exports = { assertNativeShutdown }
