import type { BrowserContext } from '@playwright/test'
import { storageKeys } from '../../web/src/storageKeys'

export function paginationHistory(): { date: string; arrival: string | null; status: string }[] {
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

export async function seedStudentPaginationHistory(context: BrowserContext): Promise<void> {
  const history = paginationHistory()
  await context.addInitScript(
    ({ accountsKey, entries }) => {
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
    { accountsKey: storageKeys.accounts, entries: history }
  )
}
