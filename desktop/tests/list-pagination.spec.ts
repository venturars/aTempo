import { expect, test } from '@playwright/test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AdminLocaleProvider } from '../../web/src/admin/adminText'
import { PeopleTable } from '../../web/src/admin/PeopleScreen'
import { useLanguageStore as useWebLanguageStore } from '../../web/src/lang/languageStore'
import { ClassesTable } from '../../web/src/student/history/HistoryScreen'
import { useLanguageStore } from '../src/renderer/src/lang/languageStore'
import { CourseOverview } from '../src/renderer/src/organization/OrganizationDashboardScreen'
import { classes, lists, organization, people, useSpanish } from './pagedLists'

test.describe('pagination of every list', () => {
  test.beforeEach(useSpanish)

  for (const list of lists) {
    test(`${list.name} shows the first 20 of 45 with the page buttons`, () => {
      const html = renderToStaticMarkup(list.render())

      expect(html).toContain(list.item(19))
      expect(html).not.toContain(list.item(20))
      expect(html).toContain(list.range)
      expect(html).toContain(`aria-label="${list.navigation}"`)
      expect(html).toMatch(/aria-current="page"[^>]*>1</)
      expect(html).toContain('aria-label="Página 3"')
      expect(html).not.toContain('aria-label="Página 4"')
    })
  }

  test('writes the desktop range and buttons in English', () => {
    useLanguageStore.setState({ choice: 'en', lang: 'en', region: 'en-GB' })
    const html = renderToStaticMarkup(createElement(CourseOverview, { model: organization }))

    expect(html).toContain('1–20 of 45 courses')
    expect(html).toContain('aria-label="Course pages"')
    expect(html).toContain('aria-label="Next page"')
    expect(html).toContain('aria-label="Page 3"')
  })

  test('writes the student web range and buttons in English', () => {
    useWebLanguageStore.setState({ choice: 'en', lang: 'en', region: 'en-GB' })
    const html = renderToStaticMarkup(createElement(ClassesTable, { history: classes }))

    expect(html).toContain('1–20 of 45 classes')
    expect(html).toContain('aria-label="Class pages"')
    expect(html).toContain('aria-label="Next page"')
    expect(html).toContain('aria-label="Page 3"')
  })

  test('writes the administration range and buttons in its language', () => {
    const table = createElement(PeopleTable, {
      people,
      currentPersonId: null,
      onEdit: () => undefined,
      onDelete: () => undefined
    })
    const html = renderToStaticMarkup(
      createElement(AdminLocaleProvider, { value: { lang: 'en', region: 'en-GB' } }, table)
    )

    expect(html).toContain('1–20 of 45 people')
    expect(html).toContain('aria-label="People pages"')
    expect(html).toContain('aria-label="Next page"')
    expect(html).toContain('aria-label="Page 3"')
  })
})
