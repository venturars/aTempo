import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'

test('capture evidence stays out of visual snapshots', () => {
  const source = readFileSync(
    path.join(__dirname, 'capture-student-justifications-pr.spec.ts'),
    'utf8'
  )
  expect(source).toContain("path.join(__dirname, 'screenshots')")
  expect(source).not.toContain('snapshotsDir')
  for (const name of [
    'panel-ficha.png',
    'panel-ficha-sin-justificantes.png',
    'pagination-student-justifications.png',
    'pagination-student-justifications-pagina-2.png'
  ]) {
    expect(source).toContain(`path.join(evidenceDir, '${name}')`)
  }
  expect(source).not.toMatch(/snapshots.*panel-ficha\.png/)
})
