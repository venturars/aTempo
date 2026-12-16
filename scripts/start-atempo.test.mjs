import { test } from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  apiSqliteInstallScript,
  ensureWebPortAvailable,
  installDependencies,
  main,
  prepareDependencies,
  startBackend,
  startProcess,
  superviseFrontends,
  stopProcess,
  uiPackageIsCurrent,
  webProcessOptions,
  waitForWeb,
  waitForDocker
} from './start-atempo.mjs'

test('detecta un segundo arranque web antes de iniciar Docker', async () => {
  const occupiedServer = createServer()
  await new Promise((resolveListen) => occupiedServer.listen(0, 'localhost', resolveListen))
  const occupiedPort = occupiedServer.address().port
  try {
    await assert.rejects(ensureWebPortAvailable(occupiedPort), /puerto web .* ya está ocupado/)
  } finally {
    await new Promise((resolveClose) => occupiedServer.close(resolveClose))
  }
  await ensureWebPortAvailable(occupiedPort)
})

test('envía al proxy web el puerto del router elegido', () => {
  const options = webProcessOptions(3005, { ATEMPO_API_ROUTER_PORT: '3004', NODE_ENV: 'development' })
  assert.equal(options.env.ATEMPO_API_ROUTER_PORT, '3005')
  assert.equal(options.env.NODE_ENV, 'development')
  assert.match(options.cwd, /web$/)
})

test('la web no recibe la credencial del servicio SQLite', () => {
  const options = webProcessOptions(3005, { ATEMPO_SQLITE_SERVICE_TOKEN: 'token-sqlite', NODE_ENV: 'development' })
  assert.equal('ATEMPO_SQLITE_SERVICE_TOKEN' in options.env, false)
  assert.equal(options.env.NODE_ENV, 'development')
})

test('prepara solo los paquetes sin ejecutable de desarrollo', (t) => {
  const roots = temporaryApplications(t)
  const installed = []
  const messages = []
  const originalLog = console.log
  console.log = (message) => messages.push(message)

  try {
    prepareDependencies({
      applications: applicationList(roots),
      exists: (path) => path.includes('web'),
      install: (path) => installed.push(path),
      uiIsCurrent: () => true
    })
  } finally {
    console.log = originalLog
  }

  assert.equal(installed.length, 1)
  assert.match(installed[0], /desktop$/)
  assert.deepEqual(messages, ['Instalando dependencias de desktop/.'])
})

test('instala dependencias de web y desktop cuando faltan ambos ejecutables', (t) => {
  const roots = temporaryApplications(t)
  const installed = []
  const originalLog = console.log
  console.log = () => {}

  try {
    prepareDependencies({ applications: applicationList(roots), exists: () => false, install: (path) => installed.push(path), uiIsCurrent: () => true })
  } finally {
    console.log = originalLog
  }

  assert.equal(installed.length, 2)
  assert.match(installed[0], /web$/)
  assert.match(installed[1], /desktop$/)
})

const uiSource = fileURLToPath(new URL('../ui/', import.meta.url))

function makeInstalledUi(root) {
  const installed = join(root, 'node_modules', 'atempo-ui')
  fs.mkdirSync(installed, { recursive: true })
  fs.copyFileSync(join(uiSource, 'package.json'), join(installed, 'package.json'))
  fs.copyFileSync(join(uiSource, 'README.md'), join(installed, 'README.md'))
  fs.cpSync(join(uiSource, 'src'), join(installed, 'src'), { recursive: true })
}

function temporaryApplications(t) {
  const directory = fs.mkdtempSync(join(tmpdir(), 'atempo-ui-test-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  return { web: join(directory, 'web'), desktop: join(directory, 'desktop') }
}

function applicationList(roots) {
  return Object.entries(roots).map(([name, root]) => [name, root, join(root, 'vite')])
}

test('detecta cambios de contenido, archivos añadidos y borrados en la copia de UI', (t) => {
  const roots = temporaryApplications(t)
  assert.equal(uiPackageIsCurrent(roots.web), false)
  makeInstalledUi(roots.web)
  assert.equal(uiPackageIsCurrent(roots.web), true)

  const installed = join(roots.web, 'node_modules', 'atempo-ui')
  fs.writeFileSync(join(installed, 'package.json'), '{}')
  assert.equal(uiPackageIsCurrent(roots.web), false)
  fs.copyFileSync(join(uiSource, 'package.json'), join(installed, 'package.json'))
  const file = join(installed, 'src', 'classNames.ts')
  fs.appendFileSync(file, '\n// copia anterior\n')
  assert.equal(uiPackageIsCurrent(roots.web), false)
  fs.copyFileSync(join(uiSource, 'src', 'classNames.ts'), file)
  fs.writeFileSync(join(installed, 'src', 'sobrante.ts'), '')
  assert.equal(uiPackageIsCurrent(roots.web), false)
  fs.rmSync(join(installed, 'src', 'sobrante.ts'))
  fs.rmSync(file)
  assert.equal(uiPackageIsCurrent(roots.web), false)
})

test('actualiza solo la copia desfasada y reutiliza ambas instalaciones al repetir', (t) => {
  const roots = temporaryApplications(t)
  makeInstalledUi(roots.web)
  makeInstalledUi(roots.desktop)
  fs.appendFileSync(join(roots.web, 'node_modules', 'atempo-ui', 'src', 'classNames.ts'), '\n// anterior\n')
  const installations = []
  const uiIsCurrent = (root) => uiPackageIsCurrent(roots[root.endsWith('web') ? 'web' : 'desktop'])
  const install = (root, options) => {
    const name = root.endsWith('web') ? 'web' : 'desktop'
    installations.push({ name, options })
    fs.rmSync(join(roots[name], 'node_modules', 'atempo-ui'), { recursive: true, force: true })
    makeInstalledUi(roots[name])
  }
  const originalLog = console.log
  console.log = () => {}
  try {
    prepareDependencies({ applications: applicationList(roots), exists: () => true, uiIsCurrent, install })
    prepareDependencies({ applications: applicationList(roots), exists: () => true, uiIsCurrent, install })
  } finally {
    console.log = originalLog
  }
  assert.deepEqual(installations, [{ name: 'web', options: { force: true } }])
  assert.equal(uiPackageIsCurrent(roots.web), true)
  assert.equal(uiPackageIsCurrent(roots.desktop), true)
})

test('una instalación fallida no se considera actualizada y se reintenta', (t) => {
  const roots = temporaryApplications(t)
  makeInstalledUi(roots.desktop)
  let attempts = 0
  const uiIsCurrent = (root) => uiPackageIsCurrent(roots[root.endsWith('web') ? 'web' : 'desktop'])
  const install = (root, options) => {
    assert.equal(root.endsWith('web'), true)
    assert.deepEqual(options, { force: false })
    attempts += 1
    if (attempts === 1) throw new Error('instalación fallida')
    makeInstalledUi(roots.web)
  }
  const originalLog = console.log
  console.log = () => {}
  try {
    assert.throws(() => prepareDependencies({ applications: applicationList(roots), exists: (path) => path.includes('desktop'), uiIsCurrent, install }), /instalación fallida/)
    assert.equal(uiPackageIsCurrent(roots.web), false)
    assert.throws(() => prepareDependencies({ applications: applicationList(roots), lockWaitMs: 0 }), /detén todos los procesos de instalación asociados/)
    fs.rmSync(join(roots.web, '.cache', 'atempo-install-lock'), { recursive: true })
    prepareDependencies({ applications: applicationList(roots), exists: (path) => path.includes('desktop'), uiIsCurrent, install })
  } finally {
    console.log = originalLog
  }
  assert.equal(attempts, 2)
  assert.equal(uiPackageIsCurrent(roots.web), true)
})

test('reintenta sin quitar el bloqueo a mano tras un error anterior a la instalación', (t) => {
  const roots = temporaryApplications(t)
  makeInstalledUi(roots.web)
  fs.writeFileSync(join(roots.web, 'vite'), '')
  const pending = join(roots.web, '.cache', 'atempo-install-pending')
  fs.mkdirSync(pending, { recursive: true })
  const lock = join(roots.web, '.cache', 'atempo-install-lock')
  const installations = []
  const options = {
    applications: applicationList({ web: roots.web }),
    lockWaitMs: 0,
    install: (root, flags) => {
      assert.equal(fs.existsSync(pending), true)
      installations.push({ root, flags })
      makeInstalledUi(root)
    }
  }

  assert.throws(() => prepareDependencies(options), { path: pending })
  assert.deepEqual(installations, [])
  assert.equal(fs.existsSync(lock), false)
  assert.equal(fs.statSync(pending).isDirectory(), true)
  fs.rmdirSync(pending)

  // La avería se ha corregido, pero un fichero real todavía necesita actualizarse.
  fs.appendFileSync(join(roots.web, 'node_modules', 'atempo-ui', 'src', 'classNames.ts'), '\n// anterior\n')
  prepareDependencies(options)
  prepareDependencies(options)

  assert.deepEqual(installations, [{ root: roots.web, flags: { force: true } }])
  assert.equal(fs.existsSync(pending), false)
  assert.equal(fs.existsSync(lock), false)
})

test('guarda el estado por aplicación fuera del checkout cuando se indica un volumen', (t) => {
  const roots = temporaryApplications(t)
  const stateRoot = join(roots.desktop, '..', 'state')
  const webLock = join(stateRoot, 'web', 'atempo-install-lock')
  const desktopState = join(stateRoot, 'desktop')
  fs.mkdirSync(webLock, { recursive: true })
  fs.mkdirSync(roots.desktop)
  // La ruta habitual del estado no es utilizable en este checkout.
  fs.writeFileSync(join(roots.desktop, '.cache'), '')
  let installs = 0

  prepareDependencies({
    stateRoot,
    applications: applicationList({ desktop: roots.desktop }),
    uiIsCurrent: () => true,
    install: () => {
      assert.equal(fs.existsSync(join(desktopState, 'atempo-install-lock')), true)
      assert.equal(fs.existsSync(join(desktopState, 'atempo-install-pending')), true)
      installs += 1
    }
  })

  assert.equal(installs, 1)
  assert.equal(fs.existsSync(webLock), true)
  assert.deepEqual(fs.readdirSync(desktopState), [])
})

test('reintenta solo desktop tras un fallo tardío y reutiliza ambas instalaciones al completar', (t) => {
  const roots = temporaryApplications(t)
  makeInstalledUi(roots.web)
  fs.writeFileSync(join(roots.web, 'vite'), '')
  const attempts = []
  const pending = join(roots.desktop, '.cache', 'atempo-install-pending')
  const options = {
    applications: applicationList(roots),
    install: (root, { force }) => {
      assert.equal(root, roots.desktop)
      attempts.push(force)
      makeInstalledUi(root)
      fs.writeFileSync(join(root, 'vite'), '')
      if (attempts.length === 1) throw new Error('fallo tardío')
    }
  }
  const originalLog = console.log
  console.log = () => {}
  try {
    assert.throws(() => prepareDependencies(options), /fallo tardío/)
    assert.equal(uiPackageIsCurrent(roots.desktop), true)
    assert.equal(fs.existsSync(join(roots.desktop, 'vite')), true)
    assert.equal(fs.existsSync(pending), true)
    assert.equal(fs.existsSync(join(roots.web, '.cache', 'atempo-install-pending')), false)
    fs.rmSync(join(roots.desktop, '.cache', 'atempo-install-lock'), { recursive: true })
    prepareDependencies(options)
    assert.equal(fs.existsSync(pending), false)
    prepareDependencies(options)
  } finally {
    console.log = originalLog
  }
  assert.deepEqual(attempts, [false, true])
})

test('la marca de una instalación interrumpida obliga a reintentar solo esa aplicación', (t) => {
  const roots = temporaryApplications(t)
  for (const root of Object.values(roots)) {
    makeInstalledUi(root)
    fs.writeFileSync(join(root, 'vite'), '')
  }
  const pending = join(roots.web, '.cache', 'atempo-install-pending')
  fs.mkdirSync(join(roots.web, '.cache'))
  fs.writeFileSync(pending, '')
  const calls = []
  const originalLog = console.log
  console.log = () => {}
  try {
    const options = {
      applications: applicationList(roots),
      install: (root, args) => calls.push({ root, args })
    }
    prepareDependencies(options)
    assert.equal(fs.existsSync(pending), false)
    prepareDependencies(options)
  } finally {
    console.log = originalLog
  }
  assert.deepEqual(calls, [{ root: roots.web, args: { force: true } }])
})

test('conserva la marca y libera el bloqueo si el instalador termina con una copia desfasada', (t) => {
  const roots = temporaryApplications(t)
  makeInstalledUi(roots.desktop)
  fs.writeFileSync(join(roots.desktop, 'vite'), '')
  const pending = join(roots.web, '.cache', 'atempo-install-pending')
  const lock = join(roots.web, '.cache', 'atempo-install-lock')
  const calls = []
  const options = {
    applications: applicationList(roots),
    lockWaitMs: 0,
    stateRoot: '',
    install: (root, { force }) => {
      assert.equal(root, roots.web)
      calls.push(force)
      fs.writeFileSync(join(root, 'vite'), '')
      makeInstalledUi(root)
      if (calls.length === 1) {
        fs.appendFileSync(join(root, 'node_modules', 'atempo-ui', 'src', 'classNames.ts'), '\n// copia anterior\n')
      }
    }
  }
  const originalLog = console.log
  console.log = () => {}
  try {
    assert.throws(() => prepareDependencies(options), /no actualizó atempo-ui/)
    assert.equal(fs.existsSync(pending), true)
    assert.equal(fs.existsSync(lock), false)
    prepareDependencies(options)
    assert.equal(fs.existsSync(pending), false)
    assert.equal(fs.existsSync(lock), false)
    prepareDependencies(options)
  } finally {
    console.log = originalLog
  }
  assert.deepEqual(calls, [false, true])
})

test('no acepta una instalación que termina sin actualizar la copia', (t) => {
  const roots = temporaryApplications(t)
  const originalLog = console.log
  console.log = () => {}
  try {
    assert.throws(() => prepareDependencies({
      applications: applicationList(roots),
      exists: () => false,
      uiIsCurrent: (root) => uiPackageIsCurrent(roots[root.endsWith('web') ? 'web' : 'desktop']),
      install: () => {}
    }), /no actualizó atempo-ui/)
  } finally {
    console.log = originalLog
  }
})

test('fuerza la instalación con lockfile congelado solo cuando se solicita', () => {
  const invocations = []
  const run = (command, args) => {
    invocations.push({ command, args })
    return { status: 0 }
  }
  installDependencies('/proyecto/web', { run, platform: 'linux' })
  installDependencies('/proyecto/web', { run, platform: 'linux', force: true })
  installDependencies('C:/proyecto/web', { run, platform: 'win32', force: true })
  assert.deepEqual(invocations[0].args, ['install', '--frozen-lockfile'])
  assert.deepEqual(invocations[1].args, ['install', '--frozen-lockfile', '--force'])
  assert.deepEqual(invocations[2].args, ['/d', '/s', '/c', 'pnpm --version'])
  assert.deepEqual(invocations[3].args, ['/d', '/s', '/c', 'pnpm install --frozen-lockfile --force'])
})

test('usa cmd.exe para ejecutar pnpm.cmd en Windows', () => {
  const invocations = []

  installDependencies('C:/proyecto/web', {
    platform: 'win32',
    run: (...args) => {
      invocations.push(args)
      return { status: 0 }
    }
  })

  assert.deepEqual(invocations.map(([command, args, options]) => [command, args, options.cwd]), [
    [process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', 'pnpm --version'], 'C:/proyecto/web'],
    [process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', 'pnpm install --frozen-lockfile'], 'C:/proyecto/web']
  ])
})

test('Windows libera el bloqueo si cmd.exe no puede arrancar pnpm y permite reintentar', (t) => {
  const roots = temporaryApplications(t)
  const state = join(roots.desktop, '.cache')
  const pending = join(state, 'atempo-install-pending')
  const lock = join(state, 'atempo-install-lock')
  let pnpmAvailable = false
  let installStatus = 0
  const commands = []
  const run = (_command, args) => {
    const pnpmCommand = args.at(-1)
    commands.push(pnpmCommand)
    if (pnpmCommand === 'pnpm --version') return { status: pnpmAvailable ? 0 : 1, pid: 123 }
    return { status: installStatus, pid: 124 }
  }
  const options = {
    applications: applicationList({ desktop: roots.desktop }),
    exists: () => true,
    uiIsCurrent: () => true,
    fullInstall: true,
    lockWaitMs: 0,
    install: (root, flags) => installDependencies(root, { ...flags, platform: 'win32', run })
  }

  assert.throws(() => prepareDependencies(options), /No se pudo ejecutar pnpm antes de instalar/)
  assert.deepEqual(commands, ['pnpm --version'])
  assert.equal(fs.existsSync(pending), true)
  assert.equal(fs.existsSync(lock), false)

  pnpmAvailable = true
  prepareDependencies(options)
  assert.deepEqual(commands.slice(1), ['pnpm --version', 'pnpm install --frozen-lockfile --force'])
  assert.equal(fs.existsSync(pending), false)
  assert.equal(fs.existsSync(lock), false)

  installStatus = 1
  assert.throws(() => prepareDependencies(options), /No se pudieron instalar las dependencias/)
  assert.deepEqual(commands.slice(3), ['pnpm --version', 'pnpm install --frozen-lockfile'])
  assert.equal(fs.existsSync(pending), true)
  assert.equal(fs.existsSync(lock), true)
})

test('propaga errores y códigos distintos de cero al instalar', () => {
  const spawnError = new Error('pnpm no está disponible')
  assert.throws(
    () => installDependencies('/proyecto/web', { run: () => ({ error: spawnError }) }),
    (error) => error === spawnError
  )
  assert.throws(
    () => installDependencies('/proyecto/web', { run: () => ({ status: 1 }) }),
    /No se pudieron instalar las dependencias/
  )
})

test('espera a que la web responda correctamente y consulta su raíz', async () => {
  const requests = []
  let pauses = 0
  await waitForWeb({ closed: new Promise(() => {}) }, {
    port: 5191,
    pause: async () => { pauses += 1 },
    request: async (url) => {
      requests.push(url)
      return { ok: requests.length === 2 }
    }
  })

  assert.equal(pauses, 2)
  assert.deepEqual(requests, ['http://localhost:5191/', 'http://localhost:5191/'])
})

test('falla al esperar si el servidor web se cierra antes de responder', async () => {
  await assert.rejects(
    waitForWeb({ closed: Promise.resolve({ code: 3 }) }, {
      pause: async () => {},
      request: async () => ({ ok: true })
    }),
    /terminó antes de estar listo.*3/
  )
})

test('falla cuando se agotan los intentos de espera de la web', async () => {
  await assert.rejects(
    waitForWeb({ closed: new Promise(() => {}) }, {
      attempts: 2,
      pause: async () => {},
      request: async () => ({ ok: false })
    }),
    /La web no responde/
  )
})

test('resuelve el cierre del proceso con código y señal', async () => {
  const child = new EventEmitter()
  const processResult = startProcess('node', ['dev'], { cwd: '/proyecto' }, {
    start: (command, args, options) => {
      assert.equal(command, 'node')
      assert.deepEqual(args, ['dev'])
      assert.equal(options.stdio, 'inherit')
      return child
    }
  })

  child.emit('close', 0, null)
  assert.deepEqual(await processResult.closed, { code: 0, signal: null })
})

test('rechaza el proceso si spawn emite un error', async () => {
  const child = new EventEmitter()
  const processResult = startProcess('node', [], {}, { start: () => child })
  const spawnError = new Error('no se pudo iniciar')
  child.emit('error', spawnError)
  await assert.rejects(processResult.closed, (error) => error === spawnError)
})

test('detiene el proceso activo y deja en paz al que ya terminó', () => {
  const signals = []
  stopProcess({ exitCode: null, signalCode: null, kill: (signal) => signals.push(signal) })
  stopProcess({ exitCode: 0, signalCode: null, kill: (signal) => signals.push(signal) })
  stopProcess(null)
  assert.deepEqual(signals, ['SIGTERM'])
})

test('en Linux indica iniciar Docker manualmente sin invocar Docker Desktop', async () => {
  let desktopStartCount = 0

  await assert.rejects(
    waitForDocker({
      platform: 'linux',
      isReady: () => false,
      startDesktop: () => { desktopStartCount += 1 }
    }),
    /Inicia manualmente el motor Docker/
  )

  assert.equal(desktopStartCount, 0)
})

test('inicia Docker Desktop en Windows y macOS hasta que el motor esté listo', async () => {
  for (const platform of ['win32', 'darwin']) {
    let readinessChecks = 0
    let desktopStartCount = 0

    await waitForDocker({
      platform,
      isReady: () => {
        readinessChecks += 1
        return readinessChecks > 1
      },
      startDesktop: () => { desktopStartCount += 1 },
      pause: async () => {}
    })

    assert.equal(desktopStartCount, 1, `${platform} debe iniciar Docker Desktop una vez`)
    assert.equal(readinessChecks, 2, `${platform} debe volver a comprobar que Docker está listo`)
  }
})

test('al cerrar Electron con código cero, detiene solo la web activa', async () => {
  const webSignals = []
  const electronSignals = []
  const webProcess = {
    child: { exitCode: null, signalCode: null, kill: (signal) => webSignals.push(signal) },
    closed: new Promise(() => {})
  }
  const electronProcess = {
    child: { exitCode: 0, signalCode: null, kill: (signal) => electronSignals.push(signal) },
    closed: Promise.resolve({ code: 0, signal: null })
  }

  await superviseFrontends(webProcess, electronProcess)

  assert.deepEqual(webSignals, ['SIGTERM'])
  assert.deepEqual(electronSignals, [])
})

test('si Electron termina con código no cero, propaga el error y detiene solo la web activa', async () => {
  const webSignals = []
  const electronSignals = []
  const webProcess = {
    child: { exitCode: null, signalCode: null, kill: (signal) => webSignals.push(signal) },
    closed: new Promise(() => {})
  }
  const electronProcess = {
    child: { exitCode: 1, signalCode: null, kill: (signal) => electronSignals.push(signal) },
    closed: Promise.resolve({ code: 1, signal: null })
  }

  await assert.rejects(
    superviseFrontends(webProcess, electronProcess),
    /Electron terminó con el código 1/
  )

  assert.deepEqual(webSignals, ['SIGTERM'])
  assert.deepEqual(electronSignals, [])
})

test('cierra web y Electron si la supervisión de la web rechaza', async () => {
  const webSignals = []
  const electronSignals = []
  const webError = new Error('falló la supervisión web')
  const webProcess = {
    child: { exitCode: null, signalCode: null, kill: (signal) => webSignals.push(signal) },
    closed: Promise.reject(webError)
  }
  const electronProcess = {
    child: { exitCode: null, signalCode: null, kill: (signal) => electronSignals.push(signal) },
    closed: new Promise(() => {})
  }

  await assert.rejects(
    superviseFrontends(webProcess, electronProcess),
    (error) => error === webError
  )

  assert.deepEqual(webSignals, ['SIGTERM'])
  assert.deepEqual(electronSignals, ['SIGTERM'])
})

test('la preparación de api-sqlite instala errors/python, data-access/sqlite y el servicio en una sola orden de pip', () => {
  const pipInstalls = apiSqliteInstallScript.match(/pip install/g) ?? []
  assert.equal(pipInstalls.length, 1)
  assert.match(apiSqliteInstallScript, /-e \/work\/errors\/python -e \/work\/data-access\/sqlite \.$/)
  assert.match(apiSqliteInstallScript, /test -x \.venv\/bin\/python \|\| python3\.13 -m venv \.venv/)
  assert.match(apiSqliteInstallScript, /--disable-pip-version-check --no-cache-dir/)
})

test('el arranque completo mantiene las APIs y Datasette', () => {
  const commands = []
  startBackend(['compose'], {}, false, (args) => commands.push(args.slice(1)))

  assert.deepEqual(commands.slice(0, -1).map((args) => args[3]), [
    'sdk', 'api-router', 'api-postgresql', 'api-sqlite', 'api-rustfs'
  ])
  assert.deepEqual(commands.at(-1), [
    'up', '-d', '--wait', 'api-router', 'api-postgresql', 'api-sqlite', 'api-rustfs', 'datasette'
  ])
})

test('prepara y arranca el router, PostgreSQL y SQLite con --router-only', async (t) => {
  const originalExists = fs.existsSync
  const originalToken = process.env.ATEMPO_ADMIN_STATE_TOKEN
  const originalServiceToken = process.env.ATEMPO_SQLITE_SERVICE_TOKEN
  const docker = t.mock.method(childProcess, 'spawnSync', () => ({ status: 0 }))
  t.mock.method(fs, 'existsSync', (path) => path.endsWith('.env') || originalExists(path))
  const health = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({ status: 'ok' })
  }))
  t.mock.method(console, 'log', () => {})
  syncBuiltinESMExports()
  const originalArgs = process.argv
  process.argv = [...originalArgs.slice(0, 2), '--router-only', '--port', '3005']
  process.env.ATEMPO_ADMIN_STATE_TOKEN = 'token-de-prueba'
  process.env.ATEMPO_SQLITE_SERVICE_TOKEN = 'token-de-servicio'
  try {
    await main()
  } finally {
    process.argv = originalArgs
    if (originalToken === undefined) delete process.env.ATEMPO_ADMIN_STATE_TOKEN
    else process.env.ATEMPO_ADMIN_STATE_TOKEN = originalToken
    if (originalServiceToken === undefined) delete process.env.ATEMPO_SQLITE_SERVICE_TOKEN
    else process.env.ATEMPO_SQLITE_SERVICE_TOKEN = originalServiceToken
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }

  const [info, ...compose] = docker.mock.calls.map(({ arguments: [command, args, options] }) => {
    assert.equal(command, 'docker')
    if (args[0] !== 'compose') return args

    assert.equal(args[1], '--env-file')
    assert.match(args[2], /\.env$/)
    assert.deepEqual(args.slice(3, 5), ['-p', 'atempo'])
    assert.equal(options.env.ATEMPO_API_ROUTER_PORT, '3005')
    assert.equal(options.env.ATEMPO_ADMIN_STATE_TOKEN, 'token-de-prueba')
    assert.equal(options.env.ATEMPO_SQLITE_SERVICE_TOKEN, 'token-de-servicio')
    return args.slice(5)
  })
  assert.deepEqual(info, ['info', '--format', '{{.ServerVersion}}'])
  assert.deepEqual(compose, [
    ['run', '--rm', '--no-deps', 'sdk', 'sh', '-ec', 'pnpm install --frozen-lockfile && pnpm build'],
    ['run', '--rm', '--no-deps', 'api-router', 'pnpm', 'install', '--frozen-lockfile', '--force'],
    ['run', '--rm', '--no-deps', 'api-postgresql', 'pnpm', 'install', '--frozen-lockfile'],
    ['run', '--rm', '--no-deps', 'api-sqlite', 'sh', '-c', apiSqliteInstallScript],
    ['up', '-d', '--wait', 'api-router', 'api-postgresql', 'api-sqlite']
  ])
  assert.equal(health.mock.calls[0].arguments[0], 'http://localhost:3005/health')
})

test('genera la credencial de SQLite una vez, la reutiliza y la entrega a Compose', async (t) => {
  const originalArgs = process.argv
  const originalExists = fs.existsSync
  const originalRead = fs.readFileSync
  const originalWrite = fs.writeFileSync
  const originalToken = process.env.ATEMPO_ADMIN_STATE_TOKEN
  const originalServiceToken = process.env.ATEMPO_SQLITE_SERVICE_TOKEN
  // Sustituto en memoria del .env y del fichero de credencial: la prueba no toca el repositorio.
  const files = new Map()
  const writes = []
  const docker = t.mock.method(childProcess, 'spawnSync', () => ({ status: 0 }))
  t.mock.method(fs, 'existsSync', (path) => path.endsWith('.env') || originalExists(path))
  t.mock.method(fs, 'readFileSync', (path, ...rest) => {
    if (path.endsWith('.env')) return ''
    if (path.endsWith('.env.sqlite-service')) {
      if (!files.has(path)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      return files.get(path)
    }
    return originalRead(path, ...rest)
  })
  t.mock.method(fs, 'writeFileSync', (path, data, options) => {
    if (!path.endsWith('.env.sqlite-service')) return originalWrite(path, data, options)
    if (files.has(path)) throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' })
    writes.push({ path, options })
    files.set(path, data)
  })
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({ status: 'ok' })
  }))
  t.mock.method(console, 'log', () => {})
  syncBuiltinESMExports()
  process.argv = [...originalArgs.slice(0, 2), '--router-only', '--port', '3005']
  process.env.ATEMPO_ADMIN_STATE_TOKEN = 'token-de-prueba'
  delete process.env.ATEMPO_SQLITE_SERVICE_TOKEN
  const tokensSentToCompose = []
  try {
    for (let run = 0; run < 2; run++) {
      docker.mock.resetCalls()
      await main()
      const [{ arguments: [, , options] }] = docker.mock.calls.filter(
        ({ arguments: [, args] }) => args[0] === 'compose'
      )
      tokensSentToCompose.push(options.env.ATEMPO_SQLITE_SERVICE_TOKEN)
    }
  } finally {
    process.argv = originalArgs
    if (originalToken === undefined) delete process.env.ATEMPO_ADMIN_STATE_TOKEN
    else process.env.ATEMPO_ADMIN_STATE_TOKEN = originalToken
    if (originalServiceToken === undefined) delete process.env.ATEMPO_SQLITE_SERVICE_TOKEN
    else process.env.ATEMPO_SQLITE_SERVICE_TOKEN = originalServiceToken
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }

  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0].options, { flag: 'wx', mode: 0o600 })
  assert.match(writes[0].path, /\.env\.sqlite-service$/)
  assert.match(tokensSentToCompose[0], /^[A-Za-z0-9_-]{43}$/)
  assert.equal(tokensSentToCompose[1], tokensSentToCompose[0])
  assert.equal(files.get(writes[0].path), tokensSentToCompose[0])
})
