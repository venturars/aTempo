import { expect, test, type Page, _electron as electron } from '@playwright/test'
import { mkdtempSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { StudentJustifications } from '../src/renderer/src/panel/StudentJustifications'
import { studentJustifications } from '../src/renderer/src/panel/roster'
import {
  closeInteractiveStudentJustificationsServer,
  interactiveStudentJustificationsUrl
} from './helpers/interactiveStudentJustifications'
import { lists, useSpanish } from './pagedLists'

const appRoot = path.resolve(__dirname, '..')
const require = createRequire(path.join(appRoot, 'package.json'))
const snapshotsDir = path.join(__dirname, 'snapshots')
const scratchDir = path.join(tmpdir(), 'atempo-capture-231')

function ensureScratchDir(): void {
  mkdirSync(scratchDir, { recursive: true })
}

async function openPanelStudent(window: Page, name: string): Promise<void> {
  await expect(window.getByRole('button', { name: 'Entrar' })).toBeVisible({ timeout: 30_000 })
  await window.evaluate(() => {
    globalThis.location.hash = '#/teacher/panel'
  })
  await expect(window.getByRole('heading', { level: 1, name: 'Hoy' })).toBeVisible({ timeout: 30_000 })
  await window.getByRole('button', { name, exact: true }).click()
  await expect(window.getByRole('heading', { level: 1, name: name })).toBeVisible()
}

test.describe('PR evidence for #231', () => {
  test.afterAll(async () => {
    await closeInteractiveStudentJustificationsServer()
  })

  test('writes desktop screenshots for the pull request', async () => {
    mkdirSync(snapshotsDir, { recursive: true })
    const executable = require('electron') as string
    const auditDir = mkdtempSync(path.join(tmpdir(), 'atempo-pr-capture-'))
    const auditFile = path.join(auditDir, 'native.jsonl')
    const app = await electron.launch({
      executablePath: executable,
      args: [
        '--force-device-scale-factor=1',
        path.join(__dirname, 'helpers/hidden-electron.cjs')
      ],
      env: {
        ...process.env,
        TZ: 'Europe/Madrid',
        ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
        ATEMPO_NATIVE_AUDIT: auditFile
      },
      cwd: appRoot,
      timeout: 60_000
    })
    try {
      const window = await app.firstWindow({ timeout: 30_000 })
      await window.setViewportSize({ width: 1440, height: 900 })
      await window.evaluate(() => document.fonts.ready)

      await openPanelStudent(window, 'Meghan Martin')
      const justifications = window.getByRole('region', { name: 'Justificantes' })
      await expect(justifications.getByText('Visita médica')).toBeVisible()
      await window.screenshot({
        path: path.join(snapshotsDir, 'panel-ficha.png'),
        animations: 'disabled',
        timeout: 120_000
      })
    } finally {
      await app.close({ force: true })
    }
  })

  test('writes static screenshots for empty justifications', async ({ page }) => {
    ensureScratchDir()
    useSpanish()
    const stylesDir = path.join(appRoot, 'out/renderer/assets')
    const css = readdirSync(stylesDir).find((file) => file.endsWith('.css'))
    if (css === undefined) {
      throw new Error('Build desktop before capturing pagination evidence')
    }
    const html = renderToStaticMarkup(
      createElement(StudentJustifications, { entries: studentJustifications('Diego Molero') })
    )
    const file = path.join(scratchDir, 'empty-student-justifications.html')
    writeFileSync(
      file,
      `<!doctype html><html lang="es" data-theme="atempo-oscuro"><head><meta charset="utf-8">` +
        `<link rel="stylesheet" href="${pathToFileURL(path.join(stylesDir, css)).href}"></head>` +
        `<body><main class="w-[48rem] bg-base-100 p-6">${html}</main></body></html>`
    )
    await page.setViewportSize({ width: 960, height: 400 })
    await page.goto(pathToFileURL(file).href)
    await page.evaluate(() => document.fonts.ready)
    await page.locator('main').screenshot({
      path: path.join(snapshotsDir, 'panel-ficha-sin-justificantes.png'),
      animations: 'disabled'
    })
  })

  test('writes pagination screenshot for student justifications list', async ({ page }) => {
    ensureScratchDir()
    useSpanish()
    const list = lists.find((entry) => entry.name === 'student-justifications')
    if (list === undefined) {
      throw new Error('Missing student-justifications list fixture')
    }
    const stylesDir = path.join(appRoot, 'out/renderer/assets')
    const css = readdirSync(stylesDir).find((file) => file.endsWith('.css'))
    if (css === undefined) {
      throw new Error('Build desktop before capturing pagination evidence')
    }
    const file = path.join(scratchDir, 'pagination-student-justifications.html')
    writeFileSync(
      file,
      `<!doctype html><html lang="es" data-theme="atempo-oscuro"><head><meta charset="utf-8">` +
        `<link rel="stylesheet" href="${pathToFileURL(path.join(stylesDir, css)).href}"></head>` +
        `<body><main class="w-[56rem] bg-base-200 p-6">${renderToStaticMarkup(list.render())}</main></body></html>`
    )
    await page.goto(pathToFileURL(file).href)
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByText(list.item(9))).toBeVisible()
    await page.locator('main').screenshot({
      path: path.join(snapshotsDir, 'pagination-student-justifications.png'),
      animations: 'disabled'
    })

    await page.goto(await interactiveStudentJustificationsUrl())
    await page.evaluate(() => document.fonts.ready)
    const main = page.locator('main')
    await main.getByRole('button', { name: 'Página 2' }).click()
    await expect(main.getByText('11–20 de 25 justificantes')).toBeVisible()
    await expect(main.getByText(list.item(10))).toBeVisible()
    await expect(main.getByText(list.item(19))).toBeVisible()
    await expect(main.getByText(list.item(9))).toHaveCount(0)
    await expect(main.getByText(list.item(20))).toHaveCount(0)
    await main.screenshot({
      path: path.join(snapshotsDir, 'pagination-student-justifications-pagina-2.png'),
      animations: 'disabled'
    })
  })
})