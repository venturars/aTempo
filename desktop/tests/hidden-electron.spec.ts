import { expect, test } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { assertHidden, launchHiddenElectron } from './helpers/electron'

test.describe.configure({ mode: 'serial' })
let smokePassed = false

test('real build renders and accepts input without native visibility or focus', async () => {
  test.setTimeout(30000)
  const app = await launchHiddenElectron()
  try {
    const page = await app.firstWindow()
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible()
    await page.getByLabel('Correo').fill('hidden@clase.test')
    await page.getByLabel('Contraseña').fill('secreta12')
    await page.getByRole('button', { name: 'Entrar' }).click()
    await expect(page.getByRole('alert')).toHaveText('El correo o la contraseña no coinciden.')
    await expect(page.getByRole('status')).toHaveCount(0)
    const text = await page.locator('body').innerText()
    expect(text).not.toContain('hidden@clase.test')
    expect(text).not.toContain('secreta12')
    await page.getByLabel('Correo').focus()
    await expect(page.getByLabel('Correo')).toBeFocused()
    await page.keyboard.press('End')
    await page.keyboard.type('.es')
    await expect(page.getByLabel('Correo')).toHaveValue('hidden@clase.test.es')
    await page.evaluate(() => {
      window.location.hash = '#/student/dashboard'
    })
    await expect(page.getByRole('heading', { name: 'Dashboard alumno', level: 1 })).toBeVisible()
    const screenshot = await page.screenshot({ path: test.info().outputPath('hidden-smoke.png') })
    expect(screenshot.length).toBeGreaterThan(10000)
    const audit = await app.evaluate(({ BrowserWindow, app }) => {
      const window = BrowserWindow.getAllWindows()[0]
      window.show()
      window.showInactive()
      window.focus()
      app.focus()
      return (
        globalThis as unknown as {
          __hiddenElectronAudit: { attempts: string[]; violations: string[]; windows: number }
        }
      ).__hiddenElectronAudit
    })
    expect(audit.attempts).toEqual(expect.arrayContaining(['show', 'showInactive', 'focus']))
    expect(audit.violations).toEqual([])
    await assertHidden(app)
    console.log(
      `Hidden smoke audit: ${JSON.stringify(audit)}; screenshot bytes=${screenshot.length}`
    )
  } finally {
    await app.close()
  }
  smokePassed = true
})

test('removes its isolated downloads after the owned Electron process is killed', async () => {
  test.skip(!smokePassed, 'The hidden smoke must pass before testing SIGKILL cleanup.')
  const app = await launchHiddenElectron()
  const { downloadDirectory, auditFile } = await app.evaluate(() => ({
    downloadDirectory: process.env.ATEMPO_HIDDEN_DOWNLOADS,
    auditFile: process.env.ATEMPO_NATIVE_AUDIT
  }))
  expect(downloadDirectory).toBeTruthy()
  expect(auditFile).toBeTruthy()
  expect(path.relative(path.resolve(__dirname, '../..'), downloadDirectory!)).not.toMatch(/^\.\./)
  expect(existsSync(downloadDirectory!)).toBe(true)
  await assertHidden(app)
  const owned = app.process()
  expect(owned.pid).toBeGreaterThan(1)
  expect(owned.kill('SIGKILL')).toBe(true)
  try {
    await app.close()
  } catch (error) {
    expect(String(error)).toMatch(/closed|exited|terminated/i)
  }
  expect(existsSync(downloadDirectory!)).toBe(false)
  const auditDirectory = path.dirname(auditFile!)
  expect(existsSync(path.join(auditDirectory, 'failure'))).toBe(false)
  const events = readFileSync(auditFile!, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { event: string })
  expect(events.filter(({ event }) => event === 'abort')).toEqual([])
  const lifecycle = readFileSync(path.join(auditDirectory, 'lifecycle.jsonl'), 'utf8')
  expect(lifecycle).toContain('cleanup-confirmed')
})
