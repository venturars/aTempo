import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commitsBetween, reviewPullRequest } from '../scripts/review-pull-request.mjs';

function validFacts(overrides = {}) {
  return {
    base: 'staging',
    head: '315-fix-commit-check',
    title: 'Fix the commit check',
    body: 'Closes #315\n',
    assignee: 'someone',
    mergeable: true,
    paths: [],
    commits: [{ subject: 'fix: accept more commit types', body: '' }],
    ...overrides,
  };
}

test('acepta los tipos que solo describen un commit', () => {
  const commits = ['build', 'ci', 'perf', 'style', 'revert']
    .map((type) => ({ subject: `${type}(web): speed up the formatter`, body: '' }));
  assert.deepEqual(reviewPullRequest(validFacts({ commits })), []);
});

test('los tipos de commit no valen como tipo de rama', () => {
  const errors = reviewPullRequest(validFacts({ head: '315-perf-formatter' }));
  assert.deepEqual(errors, ['La rama tiene que ser número-tipo-descripcion.']);
});

test('rechaza un asunto mal formado', () => {
  for (const subject of ['design: remove the sketch', 'Update files', 'perf: add the cache.']) {
    const errors = reviewPullRequest(validFacts({ commits: [{ subject, body: '' }] }));
    assert.deepEqual(errors, [`El commit no es un Conventional Commit: ${subject}`]);
  }
});

test('no lee los commits de merge', (context) => {
  const dir = mkdtempSync(join(tmpdir(), 'review-merge-'));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (...args) => execFileSync('git', [
    '-c', 'user.name=Test',
    '-c', 'user.email=test@example.com',
    '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=/dev/null',
    ...args,
  ], { cwd: dir, encoding: 'utf8' }).trim();
  const commit = (message) => run('commit', '-q', '--allow-empty', '-m', message);

  run('init', '-q', '-b', 'staging');
  commit('chore: start');
  const base = run('rev-parse', 'HEAD');
  run('switch', '-q', '-c', '315-fix-merge');
  commit('fix: keep the branch');
  run('switch', '-q', 'staging');
  commit('chore: move staging');
  run('switch', '-q', '315-fix-merge');
  run('merge', '-q', '--no-ff', '--no-edit', 'staging');
  const head = run('rev-parse', 'HEAD');

  const subjects = commitsBetween(base, head, dir).map((item) => item.subject).sort();
  assert.deepEqual(subjects, ['chore: move staging', 'fix: keep the branch']);
});
