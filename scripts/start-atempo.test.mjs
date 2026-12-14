import { test } from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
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

test('prepara solo los paquetes sin ejecutable de desarrollo', () => {
  const installed = []
  const messages = []
  const originalLog = console.log
  console.log = (message) => messages.push(message)

  try {
    prepareDependencies({
      exists: (path) => path.includes('web'),
      install: (path) => installed.push(path)
    })
  } finally {
    console.log = originalLog
  }

  assert.equal(installed.length, 1)
  assert.match(installed[0], /desktop$/)
  assert.deepEqual(messages, ['Instalando dependencias de desktop/.'])
})

test('instala dependencias de web y desktop cuando faltan ambos ejecutables', () => {
  const installed = []
  const originalLog = console.log
  console.log = () => {}

  try {
    prepareDependencies({ exists: () => false, install: (path) => installed.push(path) })
  } finally {
    console.log = originalLog
  }

  assert.equal(installed.length, 2)
  assert.match(installed[0], /web$/)
  assert.match(installed[1], /desktop$/)
})

test('usa cmd.exe para ejecutar pnpm.cmd en Windows', () => {
  let invocation

  installDependencies('C:/proyecto/web', {
    platform: 'win32',
    run: (...args) => {
      invocation = args
      return { status: 0 }
    }
  })

  assert.equal(invocation[0], process.env.ComSpec ?? 'cmd.exe')
  assert.deepEqual(invocation[1], ['/d', '/s', '/c', 'pnpm install --frozen-lockfile'])
  assert.equal(invocation[2].cwd, 'C:/proyecto/web')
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

const projectEnvFile = fileURLToPath(new URL('../.env', import.meta.url))
const projectEnvDirectory = dirname(projectEnvFile)

// Sustituye el disco por un mapa en memoria: el lanzador escribe credenciales locales junto al .env.
function mockLocalFiles(t, files) {
  t.mock.method(fs, 'existsSync', (path) => files.has(path))
  t.mock.method(fs, 'readFileSync', (path, options) => {
    if (!files.has(path)) throw Object.assign(new Error(`ENOENT ${path}`), { code: 'ENOENT' })
    return files.get(path)
  })
  t.mock.method(fs, 'writeFileSync', (path, data, options) => {
    if (options?.flag === 'wx' && files.has(path)) {
      throw Object.assign(new Error(`EEXIST ${path}`), { code: 'EEXIST' })
    }
    files.set(path, String(data))
  })
  syncBuiltinESMExports()
}

test('prepara y arranca el router, PostgreSQL y SQLite con --router-only', async (t) => {
  const originalExists = fs.existsSync
  const originalToken = process.env.ATEMPO_ADMIN_STATE_TOKEN
  const originalSqliteToken = process.env.ATEMPO_SQLITE_SERVICE_TOKEN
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
  // Fija también la credencial de api-sqlite: sin ella el lanzador escribiría .env.sqlite-service.
  process.env.ATEMPO_SQLITE_SERVICE_TOKEN = 'token-sqlite-de-prueba'
  try {
    await main()
  } finally {
    process.argv = originalArgs
    if (originalToken === undefined) delete process.env.ATEMPO_ADMIN_STATE_TOKEN
    else process.env.ATEMPO_ADMIN_STATE_TOKEN = originalToken
    if (originalSqliteToken === undefined) delete process.env.ATEMPO_SQLITE_SERVICE_TOKEN
    else process.env.ATEMPO_SQLITE_SERVICE_TOKEN = originalSqliteToken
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
    assert.equal(options.env.ATEMPO_SQLITE_SERVICE_TOKEN, 'token-sqlite-de-prueba')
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

test('genera la credencial de api-sqlite una vez y la reutiliza en el siguiente arranque', async (t) => {
  const files = new Map([[projectEnvFile, 'ATEMPO_ADMIN_STATE_TOKEN=\n']])
  const envBefore = files.get(projectEnvFile)
  mockLocalFiles(t, files)
  const originalArgs = process.argv
  const originalAdminToken = process.env.ATEMPO_ADMIN_STATE_TOKEN
  const originalSqliteToken = process.env.ATEMPO_SQLITE_SERVICE_TOKEN
  delete process.env.ATEMPO_ADMIN_STATE_TOKEN
  delete process.env.ATEMPO_SQLITE_SERVICE_TOKEN
  const docker = t.mock.method(childProcess, 'spawnSync', () => ({ status: 0 }))
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ status: 'ok' }) }))
  t.mock.method(console, 'log', () => {})
  syncBuiltinESMExports()
  process.argv = [...originalArgs.slice(0, 2), '--router-only', '--port', '3005']
  const tokens = []
  try {
    for (let start = 0; start < 2; start++) {
      docker.mock.resetCalls()
      await main()
      const compose = docker.mock.calls.find(({ arguments: [, args] }) => args[0] === 'compose')
      tokens.push(compose.arguments[2].env.ATEMPO_SQLITE_SERVICE_TOKEN)
    }
  } finally {
    process.argv = originalArgs
    if (originalAdminToken === undefined) delete process.env.ATEMPO_ADMIN_STATE_TOKEN
    else process.env.ATEMPO_ADMIN_STATE_TOKEN = originalAdminToken
    if (originalSqliteToken === undefined) delete process.env.ATEMPO_SQLITE_SERVICE_TOKEN
    else process.env.ATEMPO_SQLITE_SERVICE_TOKEN = originalSqliteToken
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }

  assert.match(tokens[0], /^[A-Za-z0-9_-]{43}$/)
  assert.equal(tokens[1], tokens[0])
  assert.equal(files.get(join(projectEnvDirectory, '.env.sqlite-service')), tokens[0])
  assert.equal(files.get(projectEnvFile), envBefore)
})

test('Compose pasa la credencial de api-sqlite al router y a api-sqlite', () => {
  const compose = fs.readFileSync(fileURLToPath(new URL('../docker-compose.yml', import.meta.url)), 'utf8')
  const services = compose.split(/^  (?=[a-z][a-z0-9-]*:$)/m)
  const router = services.find((service) => service.startsWith('api-router:'))
  const sqlite = services.find((service) => service.startsWith('api-sqlite:'))

  assert.match(router, /^      ATEMPO_SQLITE_SERVICE_TOKEN: \$\{ATEMPO_SQLITE_SERVICE_TOKEN:-\}$/m)
  assert.match(sqlite, /^      ATEMPO_SQLITE_SERVICE_TOKEN:/m)
})
