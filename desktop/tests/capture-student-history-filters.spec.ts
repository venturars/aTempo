import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { pickHistoryCalendarDay } from './studentHistoryCalendar'
import { classMorning, mockStudentSession, signIn } from './studentSession'
import { mockStudentAttendances, paginationHistory } from './studentHistoryTestData'

// Capturas de filtros y paginación del resumen (sin duplicar web-student.spec.ts).
const themes = ['atempo-oscuro', 'atempo-claro'] as const
const evidenceDir = path.join(__dirname, 'screenshots')

async function shot(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({
    path: path.join(evidenceDir, name),
    animations: 'disabled',
    fullPage: true
  })
}

for (const theme of themes) {
  test(`captures student history filters ${theme} at 390 px`, async ({ context, page }) => {
    test.setTimeout(60_000)
    mkdirSync(evidenceDir, { recursive: true })
    await mockStudentSession(context)
    await mockStudentAttendances(context, paginationHistory())
    await context.addInitScript((themeName) => {
      localStorage.setItem('atempo-student-theme', themeName)
    }, theme)
    await page.clock.setFixedTime(classMorning)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await signIn(page, 'Entrar')
    await page.getByRole('link', { name: 'Resumen' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Tu asistencia' })).toBeVisible()

    await page.locator('#history-filter-status').selectOption('tarde')
    await shot(page, `web-student-historial-filtro-tarde-${theme}-390.png`)

    await page.getByRole('button', { name: 'Quitar filtros', exact: true }).click()
    await page.locator('#history-filter-status').selectOption('justificado')
    await shot(page, `web-student-historial-filtro-justificado-${theme}-390.png`)

    await page.getByRole('button', { name: 'Quitar filtros', exact: true }).click()
    await pickHistoryCalendarDay(page, 'history-filter-from', 2)
    await pickHistoryCalendarDay(page, 'history-filter-to', 2)
    await page.locator('#history-filter-status').selectOption('ausente')
    await expect(page.getByText('No hay clases que coincidan con los filtros.')).toBeVisible()
    await shot(page, `web-student-historial-sin-resultados-${theme}-390.png`)

    await page.getByRole('button', { name: 'Quitar filtros', exact: true }).click()
    await page
      .getByRole('navigation', { name: 'Páginas de tus clases' })
      .getByLabel('Página 2', { exact: true })
      .click()
    await shot(page, `web-student-historial-pagina-2-${theme}-390.png`)
  })
}
