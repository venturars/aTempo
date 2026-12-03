import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { storageKeys } from '../../web/src/storageKeys'
import { classMorning, mockStudentSession, signIn } from './studentSession'

// Referencia visual del resumen con filtros y paginación. Escribe en tests/snapshots/.
const themes = ['atempo-oscuro', 'atempo-claro'] as const
const evidenceDir = path.join(__dirname, 'snapshots')

function paginationHistory(): { date: string; arrival: string | null; status: string }[] {
  return Array.from({ length: 25 }, (_, index) => {
    const day = index + 1
    const date = `2026-10-${String(day).padStart(2, '0')}`
    const status = (['presente', 'tarde', 'ausente', 'justificado'] as const)[index % 4]
    return {
      date,
      arrival: status === 'ausente' || status === 'justificado' ? null : '09:05',
      status
    }
  })
}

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
    const history = paginationHistory()
    await mockStudentSession(context)
    await context.addInitScript(
      ({ themeName, accountsKey, entries }) => {
        localStorage.setItem('atempo-student-theme', themeName)
        localStorage.setItem(
          accountsKey,
          JSON.stringify([
            {
              name: 'Ada López',
              email: 'ada.lopez@clase.test',
              history: entries
            }
          ])
        )
      },
      { themeName: theme, accountsKey: storageKeys.accounts, entries: history }
    )
    await page.clock.setFixedTime(classMorning)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await signIn(page, 'Entrar')
    await page.getByRole('link', { name: 'Resumen' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Tu asistencia' })).toBeVisible()

    await shot(page, `web-student-historial-${theme}-390.png`)

    await page.locator('#history-filter-status').selectOption('tarde')
    await shot(page, `web-student-historial-filtro-tarde-${theme}-390.png`)

    await page.locator('#history-filter-status').selectOption('justificado')
    await shot(page, `web-student-historial-filtro-justificado-${theme}-390.png`)

    await page.getByRole('button', { name: 'Quitar filtros', exact: true }).click()
    await page.locator('#history-filter-from').click()
    await page
      .getByRole('dialog', { name: 'Elegir día' })
      .getByRole('button', { name: /\b2\b/ })
      .first()
      .click()
    await page.locator('#history-filter-to').click()
    await page
      .getByRole('dialog', { name: 'Elegir día' })
      .getByRole('button', { name: /\b2\b/ })
      .first()
      .click()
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