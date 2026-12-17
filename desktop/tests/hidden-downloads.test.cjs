/* eslint-disable @typescript-eslint/no-require-imports -- Node verifies the CommonJS Electron bootstrap without launching Electron. */
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { installHiddenDownloads } = require('./helpers/hidden-downloads.cjs')

const workspace = path.resolve(__dirname, '../..')

test('each new session saves downloads inside the isolated directory without cancelling them', (t) => {
  const directory = fs.mkdtempSync(path.join(workspace, '.test-hidden-downloads-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const app = new EventEmitter()
  const firstSession = new EventEmitter()
  const secondSession = new EventEmitter()
  installHiddenDownloads(app, directory, workspace)
  app.emit('session-created', firstSession)
  app.emit('session-created', secondSession)

  const paths = []
  const event = { preventDefault: () => assert.fail('download was cancelled') }
  const download = { setSavePath: (value) => paths.push(value) }
  firstSession.emit('will-download', event, download)
  firstSession.emit('will-download', event, download)
  secondSession.emit('will-download', event, download)

  assert.equal(paths.length, 3)
  assert.equal(new Set(paths).size, 3)
  for (const savedPath of paths) {
    assert.equal(path.dirname(savedPath), directory)
    assert.match(path.basename(savedPath), /^[a-f0-9-]+$/)
  }
})

test('rejects the workspace root and directories outside the workspace, including symlinks', (t) => {
  const fixture = fs.mkdtempSync(path.join(workspace, '.test-hidden-downloads-'))
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }))

  const fixtureWorkspace = path.join(fixture, 'workspace')
  const outside = path.join(fixture, 'outside')
  fs.mkdirSync(fixtureWorkspace)
  fs.mkdirSync(outside)
  const link = path.join(fixtureWorkspace, 'outside')
  fs.symlinkSync(outside, link)

  for (const directory of [fixtureWorkspace, outside, link]) {
    assert.throws(
      () => installHiddenDownloads(new EventEmitter(), directory, fixtureWorkspace),
      /must be inside the workspace/
    )
  }
})
