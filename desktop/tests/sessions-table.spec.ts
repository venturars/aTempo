import { expect, test } from '@playwright/test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { useLanguageStore } from '../src/renderer/src/lang/languageStore'
import { SessionsTable } from '../src/renderer/src/panel/SessionsTable'
import {
  classSessions,
  sessionDateLabel,
  type ClassSession
} from '../src/renderer/src/panel/roster'

function longTrimester(count: number): ClassSession[] {
  return Array.from({ length: count }, (_, index) => {
    const day = new Date(2026, 8, 1 + index)
    const id = [
      day.getFullYear(),
      String(day.getMonth() + 1).padStart(2, '0'),
      String(day.getDate()).padStart(2, '0')
    ].join('-')
    return { ...classSessions[0], id }
  })
}

function renderTable(sessions: ClassSession[]): string {
  return renderToStaticMarkup(createElement(SessionsTable, { sessions }))
}

test.describe('Sesiones pagination', () => {
  test.beforeEach(() => {
    useLanguageStore.setState({ choice: 'es', lang: 'es', region: 'es-ES' })
  })

  test('shows the first 20 of 45 sessions with the page buttons', () => {
    const sessions = longTrimester(45)
    const html = renderTable(sessions)

    expect(html.match(/<tbody>.*<\/tbody>/s)?.[0].match(/<tr/g)).toHaveLength(20)
    expect(html).toContain(sessionDateLabel(sessions[19].id))
    expect(html).not.toContain(sessionDateLabel(sessions[20].id))
    expect(html).toContain('1–20 de 45 sesiones')
    expect(html).toContain('aria-label="Páginas de sesiones"')
    expect(html).toMatch(/aria-current="page"[^>]*>1</)
    expect(html).toContain('aria-label="Página 3"')
    expect(html).not.toContain('aria-label="Página 4"')
  })

  test('shows every sample session without pagination', () => {
    const html = renderTable(classSessions)

    expect(html.match(/<tbody>.*<\/tbody>/s)?.[0].match(/<tr/g)).toHaveLength(classSessions.length)
    expect(html).not.toContain('Páginas de sesiones')
  })

  test('writes the page range and buttons in English', () => {
    useLanguageStore.setState({ choice: 'en', lang: 'en', region: 'en-GB' })
    const html = renderTable(longTrimester(45))

    expect(html).toContain('1–20 of 45 sessions')
    expect(html).toContain('aria-label="Session pages"')
    expect(html).toContain('aria-label="Next page"')
    expect(html).toContain('aria-label="Page 3"')
  })
})
