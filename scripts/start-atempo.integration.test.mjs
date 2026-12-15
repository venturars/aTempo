import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installDependencies, prepareDependencies, uiPackageIsCurrent } from './start-atempo.mjs'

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
  const lock = spawnSync('pnpm', ['install', '--lockfile-only', '--ignore-scripts'], { cwd: app, env, encoding: 'utf8' })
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

test('preparar el arranque reemplaza con pnpm una copia antigua de UI y reutiliza la otra', (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), 'atempo-pnpm-real-ui-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const source = fileURLToPath(new URL('../ui/', import.meta.url))
  const ui = join(root, 'ui')
  const react = join(root, 'react')
  const apps = { web: join(root, 'web'), desktop: join(root, 'desktop') }
  fs.mkdirSync(ui)
  fs.mkdirSync(react)
  fs.writeFileSync(join(react, 'package.json'), JSON.stringify({ name: 'react', version: '19.0.0' }))
  fs.copyFileSync(join(source, 'package.json'), join(ui, 'package.json'))
  fs.cpSync(join(source, 'src'), join(ui, 'src'), { recursive: true })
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
    const lock = run('pnpm', ['install', '--lockfile-only', '--ignore-scripts', '--offline'], { cwd: app, timeout: 15000 })
    assert.equal(lock.status, 0, lock.stderr)
    installDependencies(app, { run })
    assert.equal(uiPackageIsCurrent(app), true)
  }

  const installedFile = join(apps.web, 'node_modules', 'atempo-ui', 'src', 'classNames.ts')
  fs.rmSync(installedFile)
  fs.writeFileSync(installedFile, '// versión antigua de la copia instalada\n')
  assert.equal(uiPackageIsCurrent(apps.web), false)
  const installations = []
  const appFor = (path) => apps[path.endsWith('web') ? 'web' : 'desktop']
  const originalLog = console.log
  console.log = () => {}
  try {
    const options = {
      exists: () => true,
      uiIsCurrent: (path) => uiPackageIsCurrent(appFor(path)),
      install: (path, { force }) => {
        installations.push(path.endsWith('web') ? 'web' : 'desktop')
        installDependencies(appFor(path), { run, force })
      }
    }
    prepareDependencies(options)
    prepareDependencies(options)
  } finally {
    console.log = originalLog
  }
  assert.deepEqual(installations, ['web'])
  assert.equal(uiPackageIsCurrent(apps.web), true)
  assert.equal(uiPackageIsCurrent(apps.desktop), true)
})
