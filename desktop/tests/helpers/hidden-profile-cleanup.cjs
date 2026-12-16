/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type -- Standalone test cleanup. */
const fs = require('node:fs')
const path = require('node:path')

function cleanupHiddenProfile(
  workspace,
  directory,
  ownershipToken,
  ownedPid,
  watchdogExitCode,
  isAlive
) {
  if (!Number.isSafeInteger(ownedPid) || ownedPid <= 1 || watchdogExitCode !== 0) {
    throw new Error('Cannot confirm owned Electron and watchdog exit')
  }
  if (isAlive(ownedPid) !== false) throw new Error('Owned Electron exit not confirmed')

  const resolvedWorkspace = fs.realpathSync(workspace)
  const directoryInfo = fs.lstatSync(directory)
  if (directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory()) {
    throw new Error('Invalid hidden Electron evidence directory')
  }
  const resolvedDirectory = fs.realpathSync(directory)
  const relative = path.relative(resolvedWorkspace, resolvedDirectory)
  if (
    !relative ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative) ||
    !path.basename(resolvedDirectory).startsWith('atempo-hidden-')
  ) {
    throw new Error('Hidden Electron evidence directory is outside the workspace')
  }

  const marker = path.join(resolvedDirectory, 'ownership-token')
  const markerInfo = fs.lstatSync(marker)
  if (
    markerInfo.isSymbolicLink() ||
    !markerInfo.isFile() ||
    typeof ownershipToken !== 'string' ||
    !/^[0-9a-f-]{36}$/.test(ownershipToken) ||
    fs.readFileSync(marker, 'utf8') !== ownershipToken
  ) {
    throw new Error('Hidden Electron launch ownership not confirmed')
  }

  const events = fs
    .readFileSync(path.join(resolvedDirectory, 'foreground.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  if (
    !events.some(
      (entry) =>
        entry.event === 'exit-confirmed' &&
        Array.isArray(entry.detail) &&
        entry.detail.includes(ownedPid)
    )
  ) {
    throw new Error('Watchdog did not confirm the owned Electron exit')
  }

  const profile = path.join(resolvedDirectory, 'user-data')
  const profileInfo = fs.lstatSync(profile, { throwIfNoEntry: false })
  if (!profileInfo) return
  if (profileInfo.isSymbolicLink() || !profileInfo.isDirectory()) {
    throw new Error('Invalid hidden Electron user-data directory')
  }
  if (fs.realpathSync(profile) !== profile) {
    throw new Error('Hidden Electron user-data resolves outside its evidence directory')
  }
  fs.rmSync(profile, { recursive: true })
}

module.exports = { cleanupHiddenProfile }
