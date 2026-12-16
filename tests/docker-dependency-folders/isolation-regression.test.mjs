import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('../../', import.meta.url);
const checkName = 'Dockerfile y entrypoint preparan las carpetas desde la lista';

function readDockerfile() {
  return readFileSync(new URL('Dockerfile', ROOT), 'utf8');
}

function readEntrypoint() {
  return readFileSync(new URL('docker/entrypoint.sh', ROOT), 'utf8');
}

function checkFixture(dockerfileText, entrypointText = readEntrypoint()) {
  const dir = mkdtempSync(join(tmpdir(), 'atempo-isolation-'));
  try {
    mkdirSync(join(dir, 'tests/docker-dependency-folders'), { recursive: true });
    mkdirSync(join(dir, 'docker'));
    copyFileSync(
      new URL('tests/docker-dependency-folders/dependency-folders.test.mjs', ROOT),
      join(dir, 'tests/docker-dependency-folders/dependency-folders.test.mjs'),
    );
    copyFileSync(
      new URL('tests/docker-dependency-folders/isolation-regression.test.mjs', ROOT),
      join(dir, 'tests/docker-dependency-folders/isolation-regression.test.mjs'),
    );
    writeFileSync(join(dir, 'Dockerfile'), dockerfileText);
    if (entrypointText !== null) writeFileSync(join(dir, 'docker/entrypoint.sh'), entrypointText);
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(
      process.execPath,
      [
        '--test',
        '--test-reporter=tap',
        '--test-name-pattern',
        checkName,
        'tests/docker-dependency-folders/dependency-folders.test.mjs',
      ],
      { cwd: dir, encoding: 'utf8', env },
    );
    assert.match(result.stdout, /^# tests 1$/m, result.stderr);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('acepta rutas de dependencias en etapas posteriores de producción', () => {
  const result = checkFixture(
    readDockerfile() + '\nFROM base AS production-test\nRUN mkdir /work/node_modules /work/.venv\n',
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('rechaza rutas de dependencias en la etapa base', () => {
  const dockerfile = readDockerfile();
  for (const path of ['/work/node_modules', '/work/.venv']) {
    const altered = dockerfile.replace(/^(FROM .* AS base\s*)$/m, `$1\nRUN mkdir ${path}`);
    const result = checkFixture(altered);
    assert.notEqual(result.status, 0, path);
    assert.match(result.stdout, /Dockerfile base nombra/);
  }
});

test('rechaza rutas de dependencias en el entrypoint', () => {
  const dockerfile = readDockerfile();
  const entrypoint = readEntrypoint();
  for (const path of ['/work/node_modules', '/work/.venv']) {
    const result = checkFixture(dockerfile, `${entrypoint}\nmkdir ${path}\n`);
    assert.notEqual(result.status, 0, path);
    assert.match(result.stdout, /entrypoint nombra/);
  }
});

test('rechaza una etapa base ausente o duplicada', () => {
  const dockerfile = readDockerfile();
  const missing = dockerfile.replace(/^(FROM .* AS )base$/m, '$1renamed');
  const duplicated = `${dockerfile}\nFROM node:24 AS base\n`;
  for (const altered of [missing, duplicated]) {
    const result = checkFixture(altered);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /única etapa base/);
  }
});

test('rechaza la ausencia del entrypoint', () => {
  const result = checkFixture(readDockerfile(), null);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, new RegExp(`^not ok \\d+ - ${checkName}$`, 'm'));
  assert.match(result.stdout, /ENOENT[^\n]*[\\/]docker[\\/]entrypoint\.sh/);
});
