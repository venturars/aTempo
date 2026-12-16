/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type -- The hidden Electron bootstrap uses CommonJS. */
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

function installHiddenDownloads(app, directory, workspace) {
  const resolvedDirectory = fs.realpathSync(directory)
  const resolvedWorkspace = fs.realpathSync(workspace)
  const relative = path.relative(resolvedWorkspace, resolvedDirectory)
  if (
    !relative ||
    relative.startsWith(`..${path.sep}`) ||
    relative === '..' ||
    path.isAbsolute(relative)
  ) {
    throw new Error('Hidden downloads directory must be inside the workspace')
  }

  app.on('session-created', (session) => {
    session.on('will-download', (_event, item) => {
      item.setSavePath(path.join(resolvedDirectory, randomUUID()))
    })
  })
}

module.exports = { installHiddenDownloads }
