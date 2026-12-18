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

test('production validates and builds the exact commit before contacting the VM', () => {
  const source = readFileSync(workflow, 'utf8');
  const checkout = source.indexOf('uses: actions/checkout@');
  const capture = source.indexOf('COMMIT=$(git rev-parse --verify HEAD)');
  const check = source.indexOf('run: node --test tests/deployment/*.test.mjs');
  const build = source.indexOf('run: pnpm build');
  const ssh = source.indexOf('ssh-keyscan -H');
  const deployApis = source.indexOf("git checkout --detach '$COMMIT'");
  const migrate = source.indexOf('run --rm --no-deps neon-schema');
  const apiSmoke = source.indexOf('bash scripts/smoke-deploy.sh');
  const deployWeb = source.indexOf('pnpm exec wrangler deploy');
  const webSmoke = source.indexOf('/api/health');
  assert.ok(checkout >= 0 && checkout < capture && capture < check && check < build && build < ssh);
  assert.ok(ssh < deployApis && deployApis < migrate && migrate < apiSmoke && apiSmoke < deployWeb && deployWeb < webSmoke);
  assert.match(source, /id: checkout-commit\s+run: \|\s+COMMIT=\$\(git rev-parse --verify HEAD\)\s+echo "sha=\$COMMIT" >> "\$GITHUB_OUTPUT"/);
  assert.match(source, /COMMIT: \$\{\{ steps\.checkout-commit\.outputs\.sha \}\}/);
  assert.match(source, /if ! git cat-file -e '\$COMMIT\^\{commit\}'; then[\s\S]+?exit 1\s+fi\s+git checkout --detach '\$COMMIT'\s+git reset --hard '\$COMMIT'/);
});

test('release uses its commit while manual deployment uses the requested ref', () => {
  const source = readFileSync(workflow, 'utf8');
  assert.match(source, /COMMIT_RELEASE: \$\{\{ github\.sha \}\}/);
  assert.match(source, /REF_MANUAL: \$\{\{ inputs\.ref \}\}/);
  assert.match(source, /if \[ "\$EVENTO" = "release" \]; then\s+REF="\$COMMIT_RELEASE"\s+else\s+REF="\$REF_MANUAL"\s+fi/);
  assert.match(source, /ref: \$\{\{ steps\.destino\.outputs\.ref \}\}/);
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
