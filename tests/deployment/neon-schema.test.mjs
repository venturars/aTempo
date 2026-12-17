import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import { tmpdir } from 'node:os';

const script = new URL('../../scripts/apply-neon-schema.sh', import.meta.url);
const deploy = new URL('../../scripts/deploy.sh', import.meta.url);
const workflow = new URL('../../.github/workflows/deploy-production.yml', import.meta.url);

test('schema bootstrap and upgrade apply migration 05 and stop on failure', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'atempo-schema-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const calls = join(root, 'calls');
  writeFileSync(join(root, 'psql'), `#!/bin/sh\ncase "$*" in\n  *--command=*) echo "\${TEST_CORE}" ;;\n  *) printf '%s\\n' "$*" >> "$TEST_CALLS"; case "$*" in *05_signup_attempts.sql*) [ "\${TEST_FAIL:-0}" != 1 ] || exit 1 ;; esac ;;\nesac\n`, { mode: 0o755 });
  const run = (core, fail = '0') => {
    writeFileSync(calls, '');
    const result = spawnSync('sh', [script.pathname], { encoding: 'utf8', env: { ...process.env, PATH: [root, process.env.PATH].join(delimiter), DATABASE_URL: 'redacted-test-value', TEST_CORE: core, TEST_FAIL: fail, TEST_CALLS: calls } });
    return { result, calls: readFileSync(calls, 'utf8') };
  };
  const fresh = run('f');
  assert.equal(fresh.result.status, 0);
  assert.match(fresh.calls, /01_schema.sql/);
  assert.match(fresh.calls, /05_signup_attempts.sql/);
  const upgrade = run('t');
  assert.equal(upgrade.result.status, 0);
  assert.doesNotMatch(upgrade.calls, /01_schema.sql/);
  assert.match(upgrade.calls, /05_signup_attempts.sql/);
  assert.notEqual(run('t', '1').result.status, 0);
});

test('both deployment paths run migration before starting containers', () => {
  for (const file of [deploy, workflow]) {
    const source = readFileSync(file, 'utf8');
    assert.match(source, /set -eu/);
    const migrate = source.indexOf('run --rm --no-deps neon-schema');
    const up = source.indexOf('up -d', migrate);
    assert.ok(migrate >= 0 && up > migrate);
  }
});

test('desktop-gui remains the default Docker image', () => {
  const source = readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8');
  const stages = [...source.matchAll(/^FROM\s+.+?\s+AS\s+([\w-]+)/gmi)];
  assert.equal(stages.at(-1)?.[1], 'desktop-gui');
});

test('failed migration stops the application rollout', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'atempo-rollout-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const calls = join(root, 'calls');
  writeFileSync(join(root, 'git'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(join(root, 'sudo'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$TEST_CALLS"\ncase "$*" in *"run --rm --no-deps neon-schema"*) exit 1 ;; esac\n', { mode: 0o755 });
  const source = readFileSync(deploy, 'utf8');
  const match = source.match(/^remote "(set -eu; cd '\$vm_dir'; git pull --ff-only;[^\n]+)"$/m);
  assert.ok(match, 'production rollout command is present');
  const command = match[1].replace("'$vm_dir'", '"$TEST_DIR"');
  const result = spawnSync('sh', ['-c', command], { env: { ...process.env, PATH: [root, process.env.PATH].join(delimiter), TEST_DIR: root, TEST_CALLS: calls } });
  assert.notEqual(result.status, 0);
  const commands = readFileSync(calls, 'utf8');
  assert.match(commands, /run --rm --no-deps neon-schema/);
  assert.doesNotMatch(commands, /up -d/);
});
