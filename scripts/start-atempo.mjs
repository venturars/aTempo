import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { parseEnv } from 'node:util'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const webRoot = join(projectRoot, 'web')
const desktopRoot = join(projectRoot, 'desktop')
const uiRoot = join(projectRoot, 'ui')
const webVite = join(webRoot, 'node_modules', 'vite', 'bin', 'vite.js')
const electronVite = join(desktopRoot, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
const storybookRoot = join(projectRoot, 'docs', 'storybook')
const webApplication = ['web', webRoot, webVite]
const desktopApplication = ['desktop', desktopRoot, electronVite]
const storybookApplication = ['storybook', storybookRoot, join(storybookRoot, 'node_modules', '.bin', 'storybook')]
const webPort = 5191
// El proyecto Compose conserva este nombre aunque cambie el nombre del worktree.
const composeProjectName = 'atempo'

export async function ensureWebPortAvailable(port = webPort) {
  // Detecta otra web abierta antes de preparar los contenedores.
  await new Promise((resolveAvailable, rejectAvailable) => {
    const server = createServer()
    server.once('error', (error) => {
      if (error.code === 'EADDRINUSE') {
        rejectAvailable(new Error(`El puerto web ${port} ya está ocupado. Cierra la otra instancia de aTempo antes de arrancar otra.`))
      } else {
        rejectAvailable(error)
      }
    })
    server.listen(port, 'localhost', () => server.close(resolveAvailable))
  })
}

function readOptions(args) {
  let port = 3000
  let routerOnly = false

  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--router-only') {
      routerOnly = true
    } else if (args[index] === '--port') {
      port = Number(args[++index])
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('El puerto debe ser un numero entre 1 y 65535.')
      }
    } else {
      throw new Error(`Opcion desconocida: ${args[index]}`)
    }
  }

  return { port, routerOnly }
}

function findEnvFile() {
  const envFiles = [join(projectRoot, '.env'), resolve(projectRoot, '..', '..', '.env')]
  const envFile = envFiles.find((file) => existsSync(file))
  if (!envFile) throw new Error('Falta el .env con la configuracion de Auth0.')
  return envFile
}

// El entorno o el .env mandan; si no, se genera una vez y se guarda junto al .env, fuera de Git.
function loadLocalCredential(envFile, { key, fileName, purpose }) {
  const configured = process.env[key]?.trim() || parseEnv(readFileSync(envFile, 'utf8'))[key]?.trim()
  if (configured) return configured

  const credentialFile = join(dirname(envFile), fileName)
  try {
    writeFileSync(credentialFile, randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  const credential = readFileSync(credentialFile, 'utf8').trim()
  if (!credential) throw new Error(`Falta la credencial local de ${purpose}.`)
  return credential
}

function dockerIsReady() {
  const result = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { stdio: 'ignore' })
  return result.status === 0
}

function runDocker(args, environment = process.env) {
  const result = spawnSync('docker', args, {
    cwd: projectRoot,
    env: environment,
    stdio: 'inherit'
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`docker ${args.slice(0, 2).join(' ')} ha fallado.`)
}

class InstallerNotStartedError extends Error {}

function runPnpm(args, options, { run = spawnSync, platform = process.platform } = {}) {
  // En Windows, pnpm.cmd se ejecuta desde cmd.exe con una orden fija.
  return platform === 'win32'
    ? run(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', ['pnpm', ...args].join(' ')], options)
    : run('pnpm', args, options)
}

export function installDependencies(packageRoot, { run = spawnSync, platform = process.platform, force = false } = {}) {
  const commandOptions = { run, platform }
  if (platform === 'win32') {
    // cmd.exe puede arrancar aunque no pueda ejecutar pnpm. Compruébalo antes de instalar.
    const check = runPnpm(['--version'], { cwd: packageRoot, stdio: ['ignore', 'ignore', 'inherit'] }, commandOptions)
    if (check.error || check.status !== 0) {
      throw new InstallerNotStartedError('No se pudo ejecutar pnpm antes de instalar.', { cause: check.error })
    }
  }
  const result = runPnpm(['install', '--frozen-lockfile', ...(force ? ['--force'] : [])], {
    cwd: packageRoot,
    stdio: 'inherit'
  }, commandOptions)
  if (result.error) {
    if (result.pid === 0 && (result.error.code === 'ENOENT' || result.error.code === 'EACCES')) {
      throw new InstallerNotStartedError(result.error.message, { cause: result.error })
    }
    throw result.error
  }
  if (result.status !== 0) throw new Error(`No se pudieron instalar las dependencias de ${packageRoot}.`)
}

function distributedUiPaths() {
  // pnpm usa el mismo inventario para empaquetar e instalar la dependencia local.
  const result = runPnpm(['--config.ignore-scripts=true', 'pack', '--dry-run', '--json'], {
    cwd: uiRoot,
    encoding: 'utf8'
  })
  if (result.error || result.status !== 0) {
    throw new InstallerNotStartedError(
      result.error?.message ?? (result.stderr.trim() || 'No se pudieron consultar los archivos de atempo-ui.'),
      { cause: result.error }
    )
  }
  return new Set(JSON.parse(result.stdout).files.map(({ path }) => path.split(sep).join('/')))
}

export function uiPackageIsCurrent(packageRoot, distributedPaths = distributedUiPaths()) {
  const installed = join(packageRoot, 'node_modules', 'atempo-ui')
  try {
    const entries = readdirSync(installed, { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.isDirectory())
    return entries.length === distributedPaths.size && entries.every((entry) => {
      const installedPath = join(entry.parentPath, entry.name)
      const packagePath = relative(installed, installedPath).split(sep).join('/')
      return entry.isFile() && distributedPaths.has(packagePath) &&
        readFileSync(join(uiRoot, packagePath)).equals(readFileSync(installedPath))
    })
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

export function prepareDependencies({
  exists = existsSync,
  install = installDependencies,
  uiIsCurrent,
  lockWaitMs = 30000,
  stateRoot = process.env.ATEMPO_INSTALL_STATE_DIR,
  fullInstall = false,
  applications = [webApplication, desktopApplication]
} = {}) {
  let distributedPaths
  const checkUi = uiIsCurrent ?? ((root) => uiPackageIsCurrent(root, distributedPaths ??= distributedUiPaths()))
  for (const [name, root, executable] of applications) {
    const stateDirectory = stateRoot ? resolve(stateRoot, name) : join(root, '.cache')
    const pendingFile = join(stateDirectory, 'atempo-install-pending')
    const lockPath = join(stateDirectory, 'atempo-install-lock')
    mkdirSync(stateDirectory, { recursive: true })
    const deadline = Date.now() + lockWaitMs
    while (true) {
      try {
        mkdirSync(lockPath)
        break
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
        if (Date.now() >= deadline) {
          throw new Error(`La preparación de ${name}/ sigue bloqueada en ${lockPath}. Comprueba y detén todos los procesos de instalación asociados antes de eliminar manualmente ese directorio y volver a intentar.`)
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(100, deadline - Date.now()))
      }
    }
    let canReleaseLock = true
    try {
      const alreadyInstalled = exists(executable)
      const currentUi = checkUi(root)
      const needsRepair = !alreadyInstalled || existsSync(pendingFile) || !currentUi
      if (needsRepair || fullInstall) {
        console.log(`Instalando dependencias de ${name}/.`)
        writeFileSync(pendingFile, '')
        // Desde aquí un fallo puede dejar procesos de instalación activos.
        canReleaseLock = false
        install(root, { force: alreadyInstalled && needsRepair })
        if (!checkUi(root)) throw new Error(`La instalación de ${name}/ no actualizó atempo-ui.`)
        rmSync(pendingFile)
        canReleaseLock = true
      }
    } catch (error) {
      // Si no llegó a arrancar el instalador, se puede reintentar con la marca pendiente.
      if (error instanceof InstallerNotStartedError) {
        canReleaseLock = true
        writeFileSync(pendingFile, '')
      }
      throw error
    } finally {
      if (canReleaseLock) rmSync(lockPath, { recursive: true })
    }
  }
}

export async function waitForDocker({
  platform = process.platform,
  isReady = dockerIsReady,
  startDesktop = () => runDocker(['desktop', 'start']),
  pause = delay
} = {}) {
  if (isReady()) return
  if (platform !== 'win32' && platform !== 'darwin') {
    throw new Error(`Docker no está disponible en ${platform}. Inicia manualmente el motor Docker y vuelve a intentarlo.`)
  }

  // Solo Windows y macOS admiten el autoarranque de Docker Desktop.
  startDesktop()
  for (let attempt = 0; attempt < 30; attempt++) {
    await pause(2000)
    if (isReady()) return
  }
  throw new Error('Docker no ha terminado de arrancar.')
}

async function waitForRouter(port) {
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const response = await fetch(`http://localhost:${port}/health`, {
        signal: AbortSignal.timeout(2000)
      })
      if (response.ok && (await response.json()).status === 'ok') return
    } catch {
      // El router puede seguir compilando durante el arranque.
    }
    await delay(1000)
  }
  throw new Error(`api-router no responde en http://localhost:${port}/health.`)
}

export function startProcess(command, args, options, { start = spawn } = {}) {
  const child = start(command, args, { ...options, stdio: 'inherit' })
  const closed = new Promise((resolveClose, rejectClose) => {
    child.once('error', rejectClose)
    child.once('close', (code, signal) => resolveClose({ code, signal }))
  })
  return { child, closed }
}

export function stopProcess(child) {
  if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
}

// La credencial del servicio SQLite no llega a la web ni a Electron.
function frontendEnvironment(environment) {
  const { ATEMPO_SQLITE_SERVICE_TOKEN, ...rest } = environment
  return rest
}

export function webProcessOptions(port, environment = process.env) {
  // El proxy web sigue el puerto publicado por Compose, incluso con --port.
  return { cwd: webRoot, env: { ...frontendEnvironment(environment), ATEMPO_API_ROUTER_PORT: String(port) } }
}

export async function superviseFrontends(webProcess, electronProcess) {
  try {
    // Cierra ambos procesos frontend al salir o fallar cualquiera de ellos.
    const outcome = await Promise.race([
      electronProcess.closed.then((result) => ({ process: 'Electron', result })),
      webProcess.closed.then((result) => ({ process: 'web', result }))
    ])
    if (outcome.process === 'web') {
      throw new Error(`El servidor web terminó con el código ${outcome.result.code ?? outcome.result.signal}.`)
    }
    if (outcome.result.code !== 0) {
      throw new Error(`Electron terminó con el código ${outcome.result.code ?? outcome.result.signal}.`)
    }
  } finally {
    stopProcess(electronProcess.child)
    stopProcess(webProcess.child)
  }
}

export async function waitForWeb(webProcess, {
  request = fetch,
  pause = delay,
  port = webPort,
  attempts = 30
} = {}) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const finished = await Promise.race([
      webProcess.closed.then((result) => ({ result })),
      pause(1000).then(() => null)
    ])
    if (finished) throw new Error(`El servidor web terminó antes de estar listo (código ${finished.result.code}).`)
    try {
      const response = await request(`http://localhost:${port}/`, { signal: AbortSignal.timeout(1000) })
      if (response.ok) return
    } catch {
      // Vite puede seguir compilando durante el arranque.
    }
  }
  throw new Error(`La web no responde en http://localhost:${port}/.`)
}

// errors/python y data-access/sqlite no están en PyPI: se instalan editables en la misma orden que api-sqlite.
export const apiSqliteInstallScript =
  'test -x .venv/bin/python || python3.13 -m venv .venv; ' +
  '.venv/bin/python -m pip install --disable-pip-version-check --no-cache-dir ' +
  '-e /work/errors/python -e /work/data-access/sqlite .'

export function startBackend(composeArgs, composeEnvironment, routerOnly, run = runDocker) {
  // Incorpora la versión actual del SDK antes de instalar su copia local en el router.
  run([
    ...composeArgs, 'run', '--rm', '--no-deps', 'sdk', 'sh', '-ec',
    'pnpm install --frozen-lockfile && pnpm build'
  ], composeEnvironment)
  run([
    ...composeArgs, 'run', '--rm', '--no-deps', 'api-router', 'pnpm', 'install', '--frozen-lockfile', '--force'
  ], composeEnvironment)
  // El router usa PostgreSQL para la administración y SQLite para los fichajes.
  run([
    ...composeArgs, 'run', '--rm', '--no-deps', 'api-postgresql', 'pnpm', 'install', '--frozen-lockfile'
  ], composeEnvironment)
  run([
    ...composeArgs, 'run', '--rm', '--no-deps', 'api-sqlite', 'sh', '-c', apiSqliteInstallScript
  ], composeEnvironment)
  const services = ['api-router', 'api-postgresql', 'api-sqlite']
  if (!routerOnly) {
    run([
      ...composeArgs, 'run', '--rm', '--no-deps', 'api-rustfs', 'pnpm', 'install', '--frozen-lockfile'
    ], composeEnvironment)
    services.push('api-rustfs', 'datasette')
  }
  run([...composeArgs, 'up', '-d', '--wait', ...services], composeEnvironment)
}

export async function main(args = process.argv.slice(2)) {
  if (args[0] === '--prepare-dependencies') {
    const application = [webApplication, desktopApplication, storybookApplication].find(([name]) => name === args[1])
    const fullInstall = args[2] === '--full-install'
    if (!application || (args.length !== 2 && !(args.length === 3 && fullInstall))) {
      throw new Error('Uso: --prepare-dependencies web|desktop|storybook [--full-install]')
    }
    prepareDependencies({ applications: [application], fullInstall })
    return
  }

  const { port, routerOnly } = readOptions(args)
  if (!routerOnly) await ensureWebPortAvailable()
  const envFile = findEnvFile()
  if (!routerOnly) prepareDependencies()

  await waitForDocker()
  const composeArgs = ['compose', '--env-file', envFile, '-p', composeProjectName]
  const composeEnvironment = {
    ...process.env,
    ATEMPO_API_ROUTER_PORT: String(port),
    ATEMPO_ADMIN_STATE_TOKEN: loadLocalCredential(envFile, {
      key: 'ATEMPO_ADMIN_STATE_TOKEN',
      fileName: '.env.admin-state',
      purpose: 'persistencia de la administración'
    }),
    // api-router y api-sqlite reciben la misma credencial de servicio.
    ATEMPO_SQLITE_SERVICE_TOKEN: loadLocalCredential(envFile, {
      key: 'ATEMPO_SQLITE_SERVICE_TOKEN',
      fileName: '.env.sqlite-service',
      purpose: 'acceso a la API de asistencia'
    })
  }
  startBackend(composeArgs, composeEnvironment, routerOnly)
  await waitForRouter(port)
  console.log(`api-router listo en http://localhost:${port}`)

  if (routerOnly) return

  const webProcess = startProcess(process.execPath, [webVite, '--port', String(webPort), '--strictPort'], webProcessOptions(port))
  let electronProcess
  try {
    await waitForWeb(webProcess)
    console.log(`Web lista en http://localhost:${webPort}`)
    // La pestaña Hoy usa el mismo router que la web: las llegadas del QR (POST /check-ins) salen en la lista.
    electronProcess = startProcess(process.execPath, [electronVite, 'dev', '--', '--api-transport=http'], {
      cwd: desktopRoot,
      env: { ...frontendEnvironment(process.env), ATEMPO_API_ROUTER_URL: `http://localhost:${port}` }
    })
    await superviseFrontends(webProcess, electronProcess)
  } finally {
    if (!electronProcess) stopProcess(webProcess.child)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
