import { expect, test } from '@playwright/test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { useLanguageStore } from '../src/renderer/src/lang/languageStore'
import { SessionsTable } from '../src/renderer/src/panel/SessionsTable'
import {
  classSessions,
  sessionDateLabel,
  sessionsListDemo,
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

test.describe('Sesiones table layout', () => {
  test('keeps the date and course columns apart', () => {
    const [session] = sessionsListDemo
    const html = renderTable([session])

    expect(html.match(/<colgroup>.*<\/colgroup>/s)?.[0].match(/<col /g)).toHaveLength(6)
    expect(html).toMatch(
      new RegExp(`<td class="[^"]*\\btruncate\\b[^"]*" title="${session.courseName}">`)
    )
    expect(html).toContain(`>${session.courseName}</td>`)
    expect(html).toMatch(/<div class="overflow-x-auto"><table class="[^"]*min-w-\[40rem\]/)
  })
})

test.describe('Sesiones pagination', () => {
  test.beforeEach(() => {
    useLanguageStore.setState({ choice: 'es', lang: 'es', region: 'es-ES' })
  })

  test('shows the first 10 of 25 sessions with the page buttons', () => {
    const sessions = longTrimester(25)
    const html = renderTable(sessions)

    expect(html.match(/<tbody>.*<\/tbody>/s)?.[0].match(/<tr/g)).toHaveLength(10)
    expect(html).toContain(sessionDateLabel(sessions[9].id))
    expect(html).not.toContain(sessionDateLabel(sessions[10].id))
    expect(html).toContain('1–10 de 25 sesiones')
    expect(html).toContain('aria-label="Páginas de sesiones"')
    expect(html).toMatch(/aria-current="page"[^>]*>1</)
    expect(html).toContain('aria-label="Página 3"')
    expect(html).not.toContain('aria-label="Página 4"')
  })

  test('shows the first page of sample sessions with pagination', () => {
    const html = renderTable(sessionsListDemo)

    expect(html.match(/<tbody>.*<\/tbody>/s)?.[0].match(/<tr/g)).toHaveLength(10)
    expect(html).toContain('Páginas de sesiones')
    expect(html).toContain(`de ${sessionsListDemo.length} sesiones`)
    expect(html).toContain('AI Engineering')
    expect(html).toContain('Product Design')
  })

  test('writes the page range and buttons in English', () => {
    useLanguageStore.setState({ choice: 'en', lang: 'en', region: 'en-GB' })
    const html = renderTable(longTrimester(25))

    expect(html).toContain('1–10 of 25 sessions')
    expect(html).toContain('aria-label="Session pages"')
    expect(html).toContain('aria-label="Next page"')
    expect(html).toContain('aria-label="Page 3"')
  })
})
