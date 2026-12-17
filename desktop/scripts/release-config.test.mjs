import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { validateStudentSiteForRelease } from './release-config.mjs'

test('real-router releases require the HTTPS student portal origin', () => {
  const router = 'https://router.example.com'
  assert.doesNotThrow(() => validateStudentSiteForRelease(router, 'https://students.example.com'))
  assert.doesNotThrow(() => validateStudentSiteForRelease(router, 'https://students.example.com/'))
  assert.doesNotThrow(() => validateStudentSiteForRelease(router, 'https://[2001:db8::1]'))
  for (const invalid of [
    undefined,
    '',
    'not a URL',
    'http://students.example.com',
    'https://localhost:5191',
    'https://localhost.',
    'https://sub.localhost.',
    'https://127.0.0.1',
    'https://[::1]',
    'https://[::ffff:7f00:1]',
    'https://[::ffff:127.0.0.1]',
    'https://[::]',
    'https://0.0.0.0',
    'https://user:pass@students.example.com',
    'https://students.example.com/path',
    'https://students.example.com/?q=1',
    'https://students.example.com/#fragment'
  ]) {
    assert.throws(() => validateStudentSiteForRelease(router, invalid), /VITE_STUDENT_SITE_URL/)
  }
})

test('unconfigured demo package does not require a web origin', () => {
  assert.doesNotThrow(() => validateStudentSiteForRelease('', undefined))
})

test('all supported packaging commands run the release guard', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  for (const command of ['build:unpack', 'build:win', 'build:mac', 'build:linux']) {
    assert.match(pkg.scripts[command], /^node scripts\/check-release-config\.mjs && /)
  }
})
