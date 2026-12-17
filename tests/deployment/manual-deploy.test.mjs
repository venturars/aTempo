import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, relative } from 'node:path';

const launcher = new URL('../../scripts/start-atempo.mjs', import.meta.url);
const deployScript = new URL('../../scripts/deploy.sh', import.meta.url);
const currentUi = 'export const Button = "actual";\n';
const previousUi = 'export const Badge = "anterior";\n';

function installPreviousUi(t, consumer) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'atempo-deploy-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, consumer);
  const ui = join(root, 'ui');
  const scripts = join(root, 'scripts');
  const tool = consumer === 'web' ? 'vite' : 'storybook';
  const toolRoot = join(root, tool);
  for (const dir of [app, join(ui, 'src'), scripts, join(toolRoot, 'bin')]) {
    mkdirSync(dir, { recursive: true });
  }
  copyFileSync(launcher, join(scripts, 'start-atempo.mjs'));
  writeFileSync(join(ui, 'package.json'), JSON.stringify({
    name: 'atempo-ui', version: '1.0.0', files: ['src'], type: 'module', exports: './src/index.js',
  }));
  const packageEntry = join(ui, 'src', 'index.js');
  writeFileSync(packageEntry, previousUi);
  writeFileSync(join(toolRoot, 'package.json'), JSON.stringify({
    name: tool, version: '1.0.0', bin: { [tool]: './bin/cli.js' },
  }));
  writeFileSync(join(toolRoot, 'bin', 'cli.js'), '#!/usr/bin/env node\n');
  // El lanzador web detecta el fichero publicado por Vite.
  if (tool === 'vite') writeFileSync(join(toolRoot, 'bin', 'vite.js'), '');
  writeFileSync(join(app, 'package.json'), JSON.stringify({
    name: 'atempo-consumer-test',
    version: '1.0.0',
    packageManager: 'pnpm@10.33.0',
    dependencies: { 'atempo-ui': `file:${relative(app, ui)}`, [tool]: `file:${relative(app, toolRoot)}` },
  }));
  const env = {
    ...process.env,
    TMPDIR: root,
    npm_config_store_dir: join(root, 'store'),
    npm_config_offline: 'true',
  };
  const installed = spawnSync('pnpm', ['install', '--offline', '--ignore-scripts'], {
    cwd: app, env, encoding: 'utf8', timeout: 30_000,
  });
  assert.ifError(installed.error);
  assert.equal(installed.status, 0, installed.stderr);

  const installedUi = join(app, 'node_modules', 'atempo-ui', 'src', 'index.js');
  // Un checkout reemplaza ficheros. La copia enlazada por pnpm conserva el inode anterior.
  writeFileSync(`${packageEntry}.next`, currentUi);
  renameSync(`${packageEntry}.next`, packageEntry);
  assert.equal(readFileSync(installedUi, 'utf8'), previousUi);
  return { root, app, scripts, env, installedUi };
}

function runManualDeploy(fixture, failAt) {
  const { root, scripts, installedUi } = fixture;
  const mocks = join(root, 'bin');
  const calls = join(root, 'calls');
  const mockScript = join(mocks, 'mock.mjs');
  const sshKey = join(root, 'ssh-key');
  const envFile = join(root, 'env.production');
  mkdirSync(mocks);
  copyFileSync(deployScript, join(scripts, 'deploy.sh'));
  for (const file of [calls, sshKey, envFile]) writeFileSync(file, '');
  for (const command of ['pnpm', 'scp', 'ssh', 'curl']) {
    writeFileSync(
      join(mocks, command),
      `#!/bin/sh\nexec "$ATEMPO_TEST_NODE" "$ATEMPO_TEST_MOCK" ${command} "$@"\n`,
      { mode: 0o755 },
    );
  }
  writeFileSync(mockScript, `
    import { appendFileSync, readFileSync } from 'node:fs';
    import { spawnSync } from 'node:child_process';
    const [command, ...args] = process.argv.slice(2);
    const env = process.env;
    function record(step) { appendFileSync(env.ATEMPO_TEST_CALLS, step + '\\n'); }
    if (command === 'pnpm' && args.includes('pack')) {
      const result = spawnSync('pnpm', args, {
        env: { ...env, PATH: env.ATEMPO_TEST_REAL_PATH }, stdio: 'inherit',
      });
      if (result.error) throw result.error;
      process.exit(result.status ?? 1);
    }
    if (command === 'pnpm' && args[0] === 'install') {
      record('install');
      if (env.ATEMPO_TEST_FAIL_AT === 'install') process.exit(1);
      const result = spawnSync('pnpm', args, {
        env: { ...env, PATH: env.ATEMPO_TEST_REAL_PATH }, stdio: 'inherit',
      });
      if (result.error) throw result.error;
      process.exit(result.status ?? 1);
    }
    if (command === 'pnpm' && args.join(' ') === '--dir web build') {
      record('build');
      const current = readFileSync(env.ATEMPO_TEST_INSTALLED_UI, 'utf8').includes('export const Button');
      process.exit(current && env.ATEMPO_TEST_FAIL_AT !== 'build' ? 0 : 1);
    }
    if (command === 'pnpm' && args.join(' ') === '--dir web exec wrangler deploy --config deploy/wrangler.toml') {
      record('worker');
    } else if (command === 'ssh') {
      record(args.at(-1).startsWith('chmod ') ? 'chmod' : 'vm');
    } else if (command === 'scp' || command === 'curl') {
      record(command);
    } else {
      throw new Error('Comando de prueba imprevisto: ' + command + ' ' + args.join(' '));
    }
  `);
  const result = spawnSync('sh', [join(scripts, 'deploy.sh')], {
    cwd: root,
    env: {
      ...fixture.env,
      PATH: [mocks, fixture.env.PATH].join(delimiter),
      ATEMPO_TEST_REAL_PATH: fixture.env.PATH,
      ATEMPO_TEST_NODE: process.execPath,
      ATEMPO_TEST_MOCK: mockScript,
      ATEMPO_TEST_INSTALLED_UI: installedUi,
      ATEMPO_TEST_CALLS: calls,
      ATEMPO_TEST_FAIL_AT: failAt,
      ATEMPO_VM_HOST: 'vm.invalid',
      ATEMPO_VM_DIR: '/srv/atempo-test',
      ATEMPO_VM_USER: 'atempo-test',
      ATEMPO_SSH_KEY: sshKey,
      ATEMPO_ENV_FILE: envFile,
      ATEMPO_COPY_ENV: '1',
      ATEMPO_WEB_URL: 'https://worker.invalid',
    },
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.ifError(result.error);
  return { result, calls: readFileSync(calls, 'utf8').trim().split('\n') };
}

const shellOptions = { skip: process.platform === 'win32' };

test('despliega con la UI actualizada antes de copiar el entorno o reiniciar la VM', shellOptions, (t) => {
  const fixture = installPreviousUi(t, 'web');
  const { result, calls } = runManualDeploy(fixture, '');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(calls, ['install', 'build', 'scp', 'chmod', 'vm', 'worker', 'curl']);
  assert.equal(readFileSync(fixture.installedUi, 'utf8'), currentUi);
});

for (const stage of ['install', 'build']) {
  test(`aborta el despliegue antes de tocar la VM o el Worker si falla ${stage}`, shellOptions, (t) => {
    const fixture = installPreviousUi(t, 'web');
    const { result, calls } = runManualDeploy(fixture, stage);
    assert.equal(result.status, 1, result.stderr);
    assert.deepEqual(calls, stage === 'install' ? ['install'] : ['install', 'build']);
  });
}

test('el preparador de Storybook actualiza la copia anterior en un volumen reutilizado', shellOptions, (t) => {
  const fixture = installPreviousUi(t, join('docs', 'storybook'));
  const result = spawnSync(process.execPath, [
    join(fixture.scripts, 'start-atempo.mjs'), '--prepare-dependencies', 'storybook',
  ], {
    cwd: fixture.app, env: fixture.env, encoding: 'utf8', timeout: 30_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(fixture.installedUi, 'utf8'), currentUi);
});
