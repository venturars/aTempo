import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { StudentJustifications } from '../src/renderer/src/panel/StudentJustifications'
import { studentJustifications } from '../src/renderer/src/panel/roster'
import { launchHiddenElectron } from './helpers/electron'
import {
  closeInteractiveStudentJustificationsServer,
  interactiveStudentJustificationsUrl
} from './helpers/interactiveStudentJustifications'
import { lists, useSpanish } from './pagedLists'

test('studentJustifications keeps pend and ok, newest session first', () => {
  const entries = studentJustifications('Meghan Martin')
  expect(entries.map((entry) => entry.sessionId)).toEqual(['2026-11-09', '2026-11-05'])
  expect(entries[0].reason).toBe('Visita médica')
  expect(entries[1].status).toBe('pend')
})

test('studentJustifications keeps approved and pending documents after attendance is corrected', () => {
  useSpanish()
  const corrected = studentJustifications('Meghan Martin', {
    '2026-11-09': { 'Meghan Martin': 'presente' },
    '2026-11-05': { 'Meghan Martin': 'presente' }
  })
  expect(corrected.map(({ sessionId, status }) => ({ sessionId, status }))).toEqual([
    { sessionId: '2026-11-09', status: 'ok' },
    { sessionId: '2026-11-05', status: 'pend' }
  ])

  const html = renderToStaticMarkup(createElement(StudentJustifications, { entries: corrected }))
  expect(html).toMatch(/aria-label="Descargar: Visita médica, [^"]+"/)
  expect(html).toMatch(/aria-label="Descargar: Cita familiar, [^"]+"/)
})

test('studentJustifications omits the unused Manuel Diaz reason', () => {
  const manuel = studentJustifications('Manuel Diaz')
  expect(manuel.map((entry) => entry.sessionId)).not.toContain('2026-10-27')
  expect(manuel.map((entry) => entry.reason)).not.toContain('Trámite administrativo')

  const meghan = studentJustifications('Meghan Martin')
  expect(meghan.map((entry) => entry.reason)).toEqual(['Visita médica', 'Cita familiar'])
})

test.describe('student justifications list', () => {
  test.beforeEach(useSpanish)

  test.afterAll(async () => {
    await closeInteractiveStudentJustificationsServer()
  })

  test('paginates like the other desktop lists', () => {
    const list = lists.find((entry) => entry.name === 'student-justifications')
    expect(list).toBeDefined()
    const html = renderToStaticMarkup(list!.render())
    expect(html).toContain(list!.item(9))
    expect(html).not.toContain(list!.item(10))
    expect(html).toContain(list!.range)
    expect(html).toContain(`aria-label="${list!.navigation}"`)
    expect(html).toMatch(/aria-label="Descargar: Motivo 1, [^"]+"/)
    expect(html).toContain('Aprobado')
    expect(html).toContain('Pendiente')
  })

  test('keeps status appearance and accessible download buttons', async ({ page }) => {
    await page.goto(await interactiveStudentJustificationsUrl())
    const main = page.locator('main')
    const approved = main.getByText('Aprobado', { exact: true }).first()
    const pending = main.getByText('Pendiente', { exact: true }).first()
    const download = main.getByRole('button', { name: /^Descargar: Motivo 1, / })

    expect(await approved.evaluate((element) => element.tagName)).toBe('SPAN')
    expect(await pending.evaluate((element) => element.tagName)).toBe('SPAN')
    await expect(approved).toHaveClass(/\bbadge\b/)
    await expect(approved).toHaveClass(/\bbadge-soft\b/)
    await expect(approved).toHaveClass(/\bbadge-sm\b/)
    await expect(approved).toHaveClass(/\bbadge-success\b/)
    await expect(pending).toHaveClass(/\bbadge\b/)
    await expect(pending).toHaveClass(/\bbadge-soft\b/)
    await expect(pending).toHaveClass(/\bbadge-sm\b/)
    await expect(pending).not.toHaveClass(/\bbadge-success\b/)
    await expect(download).toHaveAttribute('type', 'button')
    await expect(download).toHaveClass(/\bbtn-ghost\b/)
    await expect(download).toHaveClass(/\bbtn-xs\b/)
  })

  test('moves to page 2 and shows rows 11–20 of 25', async ({ page }) => {
    const list = lists.find((entry) => entry.name === 'student-justifications')
    expect(list).toBeDefined()
    await page.goto(await interactiveStudentJustificationsUrl())
    await page.evaluate(() => document.fonts.ready)
    const main = page.locator('main')

    await main.getByRole('button', { name: 'Página 2' }).click()
    await expect(main.getByText('11–20 de 25 justificantes')).toBeVisible()
    await expect(main.getByText(list!.item(10))).toBeVisible()
    await expect(main.getByText(list!.item(19))).toBeVisible()
    await expect(main.getByText(list!.item(9))).toHaveCount(0)
    await expect(main.getByText(list!.item(20))).toHaveCount(0)
  })

  test('shows the last justification on page 2 when there are eleven', async ({ page }) => {
    const url = new URL(await interactiveStudentJustificationsUrl())
    url.searchParams.set('count', '11')
    await page.goto(url.href)
    const main = page.locator('main')

    await expect(main.getByRole('listitem')).toHaveCount(10)
    await expect(main.getByText('1–10 de 11 justificantes')).toBeVisible()
    await expect(main.getByText('Motivo 10', { exact: true })).toBeVisible()
    await expect(main.getByText('Motivo 11', { exact: true })).toHaveCount(0)

    await main.getByRole('button', { name: 'Página 2' }).click()
    await expect(main.getByRole('listitem')).toHaveCount(1)
    await expect(main.getByText('Motivo 11', { exact: true })).toBeVisible()
    await expect(main.getByText('11–11 de 11 justificantes')).toBeVisible()
    await expect(main.getByRole('button', { name: 'Página siguiente' })).toBeDisabled()
  })

  test('shows the empty message without page controls', () => {
    const html = renderToStaticMarkup(createElement(StudentJustifications, { entries: [] }))
    expect(html).toContain('Este alumno no tiene justificantes.')
    expect(html).not.toContain('aria-label="Páginas')
  })
})

test.describe.configure({ timeout: 60_000 })

async function openStudentProfile(
  window: import('@playwright/test').Page,
  name: string
): Promise<void> {
  await expect(window.getByRole('button', { name: 'Entrar' })).toBeVisible()
  await window.evaluate(() => {
    globalThis.location.hash = '#/teacher/panel'
  })
  await expect(window.getByRole('heading', { level: 1, name: 'Hoy' })).toBeVisible()
  await window.getByRole('button', { name, exact: true }).click()
  await expect(window.getByRole('heading', { level: 1, name: name })).toBeVisible()
}

test('shows justifications with reason and session on the student file', async () => {
  test.skip(process.platform !== 'darwin', 'Electron oculto solo en macOS.')
  const app = await launchHiddenElectron([])
  try {
    const window = await app.firstWindow()
    await window.setViewportSize({ width: 1440, height: 900 })
    await openStudentProfile(window, 'Meghan Martin')

    const section = window.getByRole('region', { name: 'Justificantes' })
    await expect(section.getByRole('heading', { name: 'Justificantes' })).toBeVisible()
    await expect(section.getByText('Visita médica')).toBeVisible()
    await expect(section.getByText('Cita familiar')).toBeVisible()
    await expect(
      section.getByRole('navigation', { name: 'Páginas de justificantes del alumno' })
    ).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('downloads a sample file from a justification row', async () => {
  test.skip(process.platform !== 'darwin', 'Electron oculto solo en macOS.')
  const app = await launchHiddenElectron([])
  try {
    const window = await app.firstWindow()
    await window.setViewportSize({ width: 1440, height: 900 })
    await openStudentProfile(window, 'Meghan Martin')

    const section = window.getByRole('region', { name: 'Justificantes' })
    const downloadPromise = window.waitForEvent('download')
    await section.getByRole('button', { name: /^Descargar: Visita médica, / }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toMatch(/^justificante-.+\.txt$/)
    expect(await download.failure()).toBeNull()
    const downloadedPath = await download.path()
    expect(downloadedPath).not.toBeNull()
    expect(await readFile(downloadedPath!, 'utf8')).toContain('Meghan Martin')
  } finally {
    await app.close()
  }
})

test('shows empty state when the student has no justifications', async () => {
  test.skip(process.platform !== 'darwin', 'Electron oculto solo en macOS.')
  const app = await launchHiddenElectron([])
  try {
    const window = await app.firstWindow()
    await window.setViewportSize({ width: 1440, height: 900 })
    await openStudentProfile(window, 'Diego Molero')

    const section = window.getByRole('region', { name: 'Justificantes' })
    await expect(section).toContainText('Este alumno no tiene justificantes.')
    await expect(section.getByRole('navigation')).toHaveCount(0)
  } finally {
    await app.close()
  }
})
