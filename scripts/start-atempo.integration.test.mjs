import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { installDependencies } from './start-atempo.mjs'

function runPreparation(root, holdMs = 0, lockWaitMs = 5000) {
  const interruptedInstaller = `
    import { existsSync, writeFileSync } from 'node:fs';
    import { setTimeout as delay } from 'node:timers/promises';
    import { join } from 'node:path';
    const root = process.argv[1];
    writeFileSync(join(root, 'child-running'), '');
    while (!existsSync(join(root, 'release-child'))) await delay(20);
    writeFileSync(join(root, 'child-finished'), '');
  `
  const script = `
    import { prepareDependencies } from ${JSON.stringify(new URL('./start-atempo.mjs', import.meta.url).href)};
    import { existsSync, appendFileSync, writeFileSync } from 'node:fs';
    import { spawnSync } from 'node:child_process';
    import { join } from 'node:path';
    const root = process.argv[1];
    const executable = join(root, 'vite');
    prepareDependencies({applications: [['web', root, executable]], lockWaitMs: Number(process.argv[3]),
      uiIsCurrent: () => existsSync(executable),
      install: () => { appendFileSync(join(root, 'installs'), '1');
        if (Number(process.argv[2]) < 0) {
          spawnSync(process.execPath, ['--input-type=module', '-e', ${JSON.stringify(interruptedInstaller)}, root]);
        } else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.argv[2]));
        writeFileSync(executable, ''); }});
  `
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, root, String(holdMs), String(lockWaitMs)], { stdio: 'ignore' })
  const closed = new Promise((resolve) => child.once('close', (code, signal) => resolve({ code, signal })))
  return { child, closed }
}

async function waitForFile(path) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (fs.existsSync(path)) return
    await delay(20)
  }
  throw new Error(`No apareció ${path}`)
}

function runControlledPreparation(root, id, { fullInstall = false, stateRoot = '' } = {}) {
  const script = `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import { join } from 'node:path';
    const [root, id, fullInstall, stateRoot] = process.argv.slice(1);
    const mkdir = fs.mkdirSync;
    fs.mkdirSync = (...args) => {
      try { return mkdir(...args); }
      catch (error) {
        if (error.code === 'EEXIST' && String(args[0]).endsWith('atempo-install-lock')) {
          fs.writeFileSync(join(root, 'blocked-' + id), '');
        }
        throw error;
      }
    };
    syncBuiltinESMExports();
    const { prepareDependencies } = await import(${JSON.stringify(new URL('./start-atempo.mjs', import.meta.url).href)});
    const executable = join(root, 'vite');
    prepareDependencies({ applications: [['web', root, executable]], lockWaitMs: 10000,
      fullInstall: fullInstall === 'true', stateRoot,
      uiIsCurrent: () => fs.existsSync(executable),
      install: () => {
        fs.appendFileSync(join(root, 'installs'), id);
        fs.writeFileSync(join(root, 'installing-' + id), '');
        while (!fs.existsSync(join(root, 'release-' + id))) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
        }
        fs.writeFileSync(executable, '');
      }
    });
    fs.writeFileSync(join(root, 'finished-' + id), '');
  `
  const child = spawn(process.execPath, [
    '--input-type=module', '-e', script, root, id, String(fullInstall), stateRoot
  ], { stdio: 'ignore' })
  const closed = new Promise((resolve) => child.once('close', (code, signal) => resolve({ code, signal })))
  return { child, closed }
}

for (const [firstId, secondId] of [['A', 'B'], ['B', 'A']]) {
  test(`preparación ${firstId} precede a ${secondId} para la misma aplicación`, async (t) => {
    const root = fs.mkdtempSync(join(tmpdir(), 'atempo-ordered-'))
    const processes = []
    t.after(async () => {
      for (const process of processes) process.child.kill()
      await Promise.all(processes.map((process) => process.closed))
      fs.rmSync(root, { recursive: true, force: true })
    })
    const first = runControlledPreparation(root, firstId)
    processes.push(first)
    await waitForFile(join(root, `installing-${firstId}`))
    const second = runControlledPreparation(root, secondId)
    processes.push(second)
    await waitForFile(join(root, `blocked-${secondId}`))
    assert.equal(fs.existsSync(join(root, `finished-${firstId}`)), false)
    assert.equal(fs.existsSync(join(root, `finished-${secondId}`)), false)
    assert.equal(fs.readFileSync(join(root, 'installs'), 'utf8'), firstId)
    fs.writeFileSync(join(root, `release-${firstId}`), '')
    assert.equal((await first.closed).code, 0)
    assert.equal((await second.closed).code, 0)
    assert.equal(fs.readFileSync(join(root, 'installs'), 'utf8'), firstId)
    assert.equal(fs.existsSync(join(root, `finished-${secondId}`)), true)
  })
}

test('una aplicación prepara sus dependencias mientras otra conserva su bloqueo', async (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), 'atempo-independent-'))
  const web = join(root, 'web')
  const desktop = join(root, 'desktop')
  fs.mkdirSync(web)
  fs.mkdirSync(desktop)
  const processes = []
  t.after(async () => {
    for (const process of processes) process.child.kill()
    await Promise.all(processes.map((process) => process.closed))
    fs.rmSync(root, { recursive: true, force: true })
  })
  const first = runControlledPreparation(web, 'A')
  processes.push(first)
  await waitForFile(join(web, 'installing-A'))
  const second = runControlledPreparation(desktop, 'B')
  processes.push(second)
  await waitForFile(join(desktop, 'installing-B'))
  fs.writeFileSync(join(desktop, 'release-B'), '')
  assert.equal((await second.closed).code, 0)
  assert.equal(fs.existsSync(join(web, '.cache', 'atempo-install-lock')), true)
  assert.equal(fs.existsSync(join(web, 'finished-A')), false)
  fs.writeFileSync(join(web, 'release-A'), '')
  assert.equal((await first.closed).code, 0)
})

test('dos preparaciones comparten la exclusión y comprueban de nuevo el estado', async (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), 'atempo-lock-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const first = runPreparation(root, 500)
  await waitForFile(join(root, 'installs'))
  const second = runPreparation(root)
  assert.equal((await first.closed).code, 0)
  assert.equal((await second.closed).code, 0)
  assert.equal(fs.readFileSync(join(root, 'installs'), 'utf8'), '1')
})

test('setup espera el mismo bloqueo del arranque y hace la instalación completa', async (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), 'atempo-setup-lock-'))
  const stateRoot = join(root, 'shared-state')
  const processes = []
  t.after(async () => {
    for (const process of processes) process.child.kill()
    await Promise.all(processes.map((process) => process.closed))
    fs.rmSync(root, { recursive: true, force: true })
  })

  const launch = runControlledPreparation(root, 'launch', { stateRoot })
  processes.push(launch)
  await waitForFile(join(root, 'installing-launch'))
  const setup = runControlledPreparation(root, 'setup', { stateRoot, fullInstall: true })
  processes.push(setup)
  await waitForFile(join(root, 'blocked-setup'))
  const lock = join(stateRoot, 'web', 'atempo-install-lock')
  assert.equal(fs.existsSync(lock), true)
  assert.equal(fs.readFileSync(join(root, 'installs'), 'utf8'), 'launch')

  fs.writeFileSync(join(root, 'release-launch'), '')
  assert.equal((await launch.closed).code, 0)
  await waitForFile(join(root, 'installing-setup'))
  assert.equal(fs.existsSync(lock), true)
  assert.equal(fs.readFileSync(join(root, 'installs'), 'utf8'), 'launchsetup')

  fs.writeFileSync(join(root, 'release-setup'), '')
  assert.equal((await setup.closed).code, 0)
  assert.deepEqual(fs.readdirSync(join(stateRoot, 'web')), [])
})

test('un bloqueo interrumpido impide que dos recuperadores reinstalen', async (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), 'atempo-lock-interrupted-'))
  const first = runPreparation(root, -1)
  const release = join(root, 'release-child')
  const finished = join(root, 'child-finished')
  t.after(async () => {
    first.child.kill()
    await first.closed
    fs.writeFileSync(release, '')
    if (fs.existsSync(join(root, 'child-running'))) await waitForFile(finished)
    fs.rmSync(root, { recursive: true, force: true })
  })
  await waitForFile(join(root, 'child-running'))
  first.child.kill('SIGKILL')
  await first.closed
  const second = runPreparation(root, 0, 50)
  const third = runPreparation(root, 0, 50)
  assert.notEqual((await second.closed).code, 0)
  assert.notEqual((await third.closed).code, 0)
  assert.equal(fs.readFileSync(join(root, 'installs'), 'utf8'), '1')
  assert.equal(fs.existsSync(join(root, '.cache', 'atempo-install-pending')), true)
  assert.equal(fs.existsSync(finished), false)
  fs.writeFileSync(release, '')
  await waitForFile(finished)
  fs.rmSync(join(root, '.cache', 'atempo-install-lock'), { recursive: true })
  const recovered = runPreparation(root)
  assert.equal((await recovered.closed).code, 0)
  assert.equal(fs.readFileSync(join(root, 'installs'), 'utf8'), '11')
})

for (const code of ['ENOENT', 'EACCES']) {
  test(`prepara Electron con la UI actualizada después de recuperar pnpm (${code})`, { skip: process.platform === 'win32' }, (t) => {
    const root = fs.mkdtempSync(join(tmpdir(), 'atempo-restore-pnpm-'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    const bin = join(root, 'bin')
    const pnpm = join(bin, 'pnpm')
    const launcher = join(root, 'scripts', 'start-atempo.mjs')
    const desktop = join(root, 'desktop')
    const installed = join(desktop, 'node_modules', 'atempo-ui')
    const executable = join(desktop, 'node_modules', 'electron-vite', 'bin')
    const ui = join(root, 'ui')
    const state = join(desktop, '.cache')
    const marker = join(state, 'atempo-install-pending')
    const lock = join(state, 'atempo-install-lock')
    for (const path of [bin, join(root, 'scripts'), join(installed, 'src'), executable, join(ui, 'src')]) {
      fs.mkdirSync(path, { recursive: true })
    }
    fs.copyFileSync(new URL('./start-atempo.mjs', import.meta.url), launcher)
    fs.writeFileSync(join(executable, 'electron-vite.js'), '')
    for (const path of [ui, installed]) fs.writeFileSync(join(path, 'package.json'), '{}')
    fs.writeFileSync(join(ui, 'src', 'index.js'), 'actual')
    const installedIndex = join(installed, 'src', 'index.js')
    fs.writeFileSync(installedIndex, 'anterior')

    const run = () => spawnSync(process.execPath, [launcher, '--prepare-dependencies', 'desktop'], {
      env: { ...process.env, PATH: bin, ATEMPO_INSTALL_STATE_DIR: '' },
      encoding: 'utf8',
      timeout: 5000
    })
    const pnpmScript = `#!/bin/sh
if [ "$*" = '--config.ignore-scripts=true pack --dry-run --json' ]; then
  printf '%s' '{"files":[{"path":"package.json"},{"path":"src/index.js"}]}'
  exit 0
fi
test "$*" = 'install --frozen-lockfile --force' || exit 1
printf actual > node_modules/atempo-ui/src/index.js
`
    if (code === 'EACCES') fs.writeFileSync(pnpm, pnpmScript, { mode: 0o644 })
    const failed = run()
    assert.equal(failed.status, 1, failed.stderr)
    assert.match(failed.stderr, new RegExp(`spawnSync pnpm ${code}`))
    assert.equal(fs.existsSync(lock), false)
    assert.equal(fs.existsSync(marker), true)
    assert.equal(fs.readFileSync(installedIndex, 'utf8'), 'anterior')

    fs.writeFileSync(pnpm, pnpmScript)
    fs.chmodSync(pnpm, 0o755)
    const recovered = run()
    assert.equal(recovered.status, 0, recovered.stderr)
    assert.equal(fs.readFileSync(installedIndex, 'utf8'), 'actual')
    assert.equal(fs.existsSync(marker), false)
    assert.equal(fs.existsSync(lock), false)
    assert.equal(fs.existsSync(join(root, 'web')), false)
  })
}

function prepareLockfile(cwd, { run = spawnSync, platform = process.platform, env = process.env } = {}) {
  const command = platform === 'win32' ? (process.env.ComSpec ?? 'cmd.exe') : 'pnpm'
  const args = platform === 'win32'
    ? ['/d', '/s', '/c', 'pnpm install --lockfile-only --ignore-scripts --offline']
    : ['install', '--lockfile-only', '--ignore-scripts', '--offline']
  return run(command, args, { cwd, env, encoding: 'utf8', timeout: 15000 })
}

test('prepara lockfiles con la invocación adecuada para cada plataforma', () => {
  const calls = []
  const run = (command, args, options) => {
    calls.push({ command, args, options })
    return { status: 0 }
  }
  prepareLockfile('/proyecto/web', { run, platform: 'linux' })
  prepareLockfile('C:/proyecto/web', { run, platform: 'win32' })
  assert.equal(calls[0].command, 'pnpm')
  assert.deepEqual(calls[0].args, ['install', '--lockfile-only', '--ignore-scripts', '--offline'])
  assert.equal(calls[1].command, process.env.ComSpec ?? 'cmd.exe')
  assert.deepEqual(calls[1].args, ['/d', '/s', '/c', 'pnpm install --lockfile-only --ignore-scripts --offline'])
  assert.equal(calls[1].options.cwd, 'C:/proyecto/web')
})

test('pnpm actualiza una dependencia local con el lockfile congelado', (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), 'atempo-pnpm-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const ui = join(root, 'ui')
  const app = join(root, 'app')
  fs.mkdirSync(join(ui, 'src'), { recursive: true })
  fs.mkdirSync(app)
  fs.writeFileSync(join(ui, 'package.json'), JSON.stringify({ name: 'atempo-ui', version: '1.0.0', files: ['src'] }))
  fs.writeFileSync(join(ui, 'src', 'index.js'), 'export const version = "anterior"\n')
  fs.writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'app-test', version: '1.0.0', dependencies: { 'atempo-ui': 'file:../ui' } }))
  const env = { ...process.env, npm_config_store_dir: join(root, 'store'), npm_config_offline: 'true' }
  const lock = prepareLockfile(app, { env })
  assert.equal(lock.status, 0, lock.stderr)
  const run = (command, args, options) => spawnSync(command, args, { ...options, env, stdio: 'pipe', encoding: 'utf8' })

  installDependencies(app, { run })
  const installed = join(app, 'node_modules', 'atempo-ui', 'src', 'index.js')
  assert.match(fs.readFileSync(installed, 'utf8'), /anterior/)
  // Sustituye el inode para reproducir una actualización real, sin modificar la copia instalada.
  fs.rmSync(join(ui, 'src', 'index.js'))
  fs.writeFileSync(join(ui, 'src', 'index.js'), 'export const version = "actual"\n')
  assert.match(fs.readFileSync(installed, 'utf8'), /anterior/)

  installDependencies(app, { run, force: true })
  assert.match(fs.readFileSync(installed, 'utf8'), /actual/)
})

test('el arranque compara con pnpm el contenido distribuido de la UI', async (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), 'atempo-pnpm-real-ui-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const source = fileURLToPath(new URL('../ui/', import.meta.url))
  const ui = join(root, 'ui')
  const react = join(root, 'react')
  const scripts = join(root, 'scripts')
  const apps = { web: join(root, 'web'), desktop: join(root, 'desktop') }
  fs.mkdirSync(ui)
  fs.mkdirSync(react)
  fs.mkdirSync(scripts)
  const launcher = join(scripts, 'start-atempo.mjs')
  fs.copyFileSync(new URL('./start-atempo.mjs', import.meta.url), launcher)
  const { prepareDependencies, uiPackageIsCurrent } = await import(pathToFileURL(launcher))
  fs.writeFileSync(join(react, 'package.json'), JSON.stringify({ name: 'react', version: '19.0.0' }))
  fs.copyFileSync(join(source, 'package.json'), join(ui, 'package.json'))
  fs.copyFileSync(join(source, 'README.md'), join(ui, 'README.md'))
  fs.cpSync(join(source, 'src'), join(ui, 'src'), { recursive: true })
  fs.mkdirSync(join(ui, 'src', 'vacía', 'anidada'), { recursive: true })
  fs.writeFileSync(join(ui, 'src', '.DS_Store'), 'ignorado')
  const env = {
    ...process.env,
    npm_config_store_dir: join(root, 'store'),
    npm_config_offline: 'true',
    npm_config_auto_install_peers: 'false'
  }
  const run = (command, args, options) => spawnSync(command, args, { ...options, env, stdio: 'pipe', encoding: 'utf8' })
  for (const [name, app] of Object.entries(apps)) {
    fs.mkdirSync(app)
    fs.writeFileSync(join(app, '.npmrc'), 'offline=true\n')
    fs.writeFileSync(join(app, 'package.json'), JSON.stringify({
      name: `${name}-test`, version: '1.0.0', dependencies: { 'atempo-ui': 'file:../ui', react: 'file:../react' }
    }))
    const lock = prepareLockfile(app, { run, env })
    assert.equal(lock.status, 0, lock.stderr)
    installDependencies(app, { run })
    assert.equal(fs.existsSync(join(app, 'node_modules', 'atempo-ui', 'src', 'vacía')), false)
    assert.equal(fs.existsSync(join(app, 'node_modules', 'atempo-ui', 'src', '.DS_Store')), false)
    assert.equal(uiPackageIsCurrent(app), true)
  }

  const installedFile = join(apps.web, 'node_modules', 'atempo-ui', 'src', 'classNames.ts')
  fs.rmSync(installedFile)
  fs.writeFileSync(installedFile, '// versión antigua de la copia instalada\n')
  assert.equal(uiPackageIsCurrent(apps.web), false)
  const installations = []
  const options = {
    applications: Object.entries(apps).map(([name, path]) => [name, path, join(path, 'vite')]),
    exists: () => true,
    install: (path, { force }) => {
      installations.push(path.endsWith('web') ? 'web' : 'desktop')
      installDependencies(path, { run, force })
    }
  }
  const originalLog = console.log
  console.log = () => {}
  try {
    prepareDependencies(options)
    prepareDependencies(options)
    assert.deepEqual(installations, ['web'])

    fs.writeFileSync(join(ui, 'README.new'), 'Contenido distribuido actualizado')
    fs.renameSync(join(ui, 'README.new'), join(ui, 'README.md'))
    assert.equal(uiPackageIsCurrent(apps.desktop), false)
    prepareDependencies(options)
    prepareDependencies(options)
  } finally {
    console.log = originalLog
  }
  assert.deepEqual(installations, ['web', 'web', 'desktop'])
  assert.equal(uiPackageIsCurrent(apps.web), true)
  assert.equal(uiPackageIsCurrent(apps.desktop), true)
  for (const app of Object.values(apps)) {
    assert.equal(fs.readFileSync(join(app, 'node_modules', 'atempo-ui', 'README.md'), 'utf8'), 'Contenido distribuido actualizado')
    assert.deepEqual(fs.readdirSync(join(app, '.cache')), [])
  }

  await t.test('verifica los archivos añadidos y borrados durante la instalación', () => {
    const executable = join(apps.web, 'vite')
    const extra = join(ui, 'src', 'extra.ts')
    const installedExtra = join(apps.web, 'node_modules', 'atempo-ui', 'src', 'extra.ts')
    const extraContent = 'export const extra = true\n'
    fs.writeFileSync(executable, '')

    for (const addFile of [true, false]) {
      fs.rmSync(installedFile)
      fs.writeFileSync(installedFile, '// versión antigua de la copia instalada\n')
      const installs = []
      const launch = {
        applications: [['web', apps.web, executable]],
        lockWaitMs: 0,
        stateRoot: '',
        install: (app, { force }) => {
          installs.push(force)
          // La comprobación inicial ya terminó y pnpm todavía no ha copiado la UI.
          if (addFile) fs.writeFileSync(extra, extraContent)
          else fs.rmSync(extra)
          installDependencies(app, { run, force })
        }
      }

      prepareDependencies(launch)
      assert.equal(fs.existsSync(installedExtra), addFile)
      if (addFile) assert.equal(fs.readFileSync(installedExtra, 'utf8'), extraContent)
      assert.deepEqual(fs.readdirSync(join(apps.web, '.cache')), [])
      prepareDependencies(launch)
      assert.deepEqual(installs, [true])
    }
  })
})
