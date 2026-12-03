import { expect, type Locator, type Page } from '@playwright/test'

export async function openDatePicker(page: Page, boundId: string): Promise<Locator> {
  await page.locator(`#${boundId}`).click()
  const dialog = page.getByRole('dialog', { name: 'Elegir día' })
  await expect(dialog).toBeVisible()
  return dialog
}

export async function goToMonthCaption(dialog: Locator, captionPattern: RegExp): Promise<void> {
  const previous = dialog.getByRole('button', { name: /anterior|previous/i })
  for (let step = 0; step < 12; step++) {
    const caption = await dialog.locator('.rdp-month_caption').innerText()
    if (captionPattern.test(caption)) return
    await previous.click()
  }
  throw new Error(`Month caption ${captionPattern} not found`)
}

export async function pickDayInDialog(dialog: Locator, day: number): Promise<void> {
  await dialog
    .getByRole('button', { name: new RegExp(`\\b${day}\\b`) })
    .first()
    .click()
}

/** El reloj de las pruebas apunta a noviembre 2026; el historial de paginación está en octubre. */
export async function pickHistoryCalendarDay(
  page: Page,
  boundId: string,
  day: number,
  captionPattern = /octubre.*2026/i
): Promise<void> {
  const dialog = await openDatePicker(page, boundId)
  await goToMonthCaption(dialog, captionPattern)
  await pickDayInDialog(dialog, day)
}
