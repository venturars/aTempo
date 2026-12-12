import { expect, test, type Locator, type Page } from '@playwright/test'
import { countsAsAttendance } from '../../web/src/student/attendanceStatus'
import { pickHistoryCalendarDay } from './studentHistoryCalendar'
import { classMorning, mockStudentSession, signIn } from './studentSession'
import { exampleHistory, mockStudentAttendances, paginationHistory } from './studentHistoryTestData'

async function openHistory(page: Page): Promise<void> {
  await signIn(page, 'Entrar')
  await page.getByRole('link', { name: 'Resumen' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Tu asistencia' })).toBeVisible()
}

function totalsSection(page: Page): Locator {
  return page.getByRole('region', { name: 'Totales' })
}

async function readTotals(page: Page): Promise<string[]> {
  return totalsSection(page).locator('dd').allTextContents()
}

test.describe('student history filters in the UI', () => {
  test.beforeEach(async ({ context, page }) => {
    await mockStudentSession(context)
    await mockStudentAttendances(context, paginationHistory())
    await page.clock.setFixedTime(classMorning)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
  })

  test('selects a past date in the calendar and filters from that day', async ({ page }) => {
    await openHistory(page)
    await pickHistoryCalendarDay(page, 'history-filter-from', 20)
    const rows = page.locator('table.panel-table tbody tr')
    await expect(rows).toHaveCount(6)
    await expect(rows.first().locator('td').first()).toContainText('25')
    await expect(rows.last().locator('td').first()).toContainText('20')
  })

  test('filters with only an end date', async ({ page }) => {
    await openHistory(page)
    await pickHistoryCalendarDay(page, 'history-filter-to', 5)
    const rows = page.locator('table.panel-table tbody tr')
    await expect(rows).toHaveCount(5)
    await expect(rows.first().locator('td').first()).toContainText('5')
  })

  test('shows an error when the start date is after the end date', async ({ page }) => {
    await openHistory(page)
    await pickHistoryCalendarDay(page, 'history-filter-from', 20)
    await pickHistoryCalendarDay(page, 'history-filter-to', 5)
    await expect(
      page.getByText('La fecha inicial no puede ser posterior a la fecha final.')
    ).toBeVisible()
    await expect(page.locator('table.panel-table tbody tr')).toHaveCount(0)
  })

  test('shows a message when filters match nothing', async ({ page }) => {
    await openHistory(page)
    await pickHistoryCalendarDay(page, 'history-filter-from', 2)
    await pickHistoryCalendarDay(page, 'history-filter-to', 2)
    await page.locator('#history-filter-status').selectOption('ausente')
    await expect(page.getByText('No hay clases que coincidan con los filtros.')).toBeVisible()
  })

  test('clears filters and shows the full paginated list again', async ({ page }) => {
    await openHistory(page)
    await page.locator('#history-filter-status').selectOption('tarde')
    await expect(page.locator('table.panel-table tbody tr')).toHaveCount(6)
    await page.getByRole('button', { name: 'Quitar filtros', exact: true }).click()
    await expect(page.locator('table.panel-table tbody tr')).toHaveCount(10)
    await expect(
      page
        .getByRole('navigation', { name: 'Páginas de tus clases' })
        .getByLabel('Página 2', { exact: true })
    ).toBeVisible()
  })

  test('keeps global totals when list filters change', async ({ page }) => {
    await openHistory(page)
    const before = await readTotals(page)
    await page.locator('#history-filter-status').selectOption('tarde')
    await expect(await readTotals(page)).toEqual(before)
    await pickHistoryCalendarDay(page, 'history-filter-from', 1)
    await expect(await readTotals(page)).toEqual(before)
  })

  test('paginates filtered results and returns to page one when the filter changes', async ({
    page
  }) => {
    await openHistory(page)
    await pickHistoryCalendarDay(page, 'history-filter-from', 1)
    const rows = page.locator('table.panel-table tbody tr')
    await expect(rows).toHaveCount(10)
    await expect(rows.first().locator('td').first()).toContainText('25')
    const pages = page.getByRole('navigation', { name: 'Páginas de tus clases' })
    await pages.getByLabel('Página 2', { exact: true }).click()
    await expect(rows).toHaveCount(10)
    await expect(rows.first().locator('td').first()).toContainText('15')
    await page.locator('#history-filter-status').selectOption('tarde')
    await expect(rows).toHaveCount(6)
    await expect(rows.first().locator('td').first()).toContainText('22')
    await expect(pages.getByLabel('Página 2', { exact: true })).toHaveCount(0)
  })
})

test.describe('attendance totals', () => {
  test('does not count justified absences as attendance', () => {
    const history = exampleHistory
    const attended = history.filter((entry) => countsAsAttendance(entry.status)).length
    expect(history.some((entry) => entry.status === 'justificado')).toBe(true)
    expect(attended).toBe(history.filter((entry) => entry.status !== 'ausente').length - 1)
  })

  test('pagination fixture has more than ten classes', () => {
    expect(paginationHistory()).toHaveLength(25)
  })
})
