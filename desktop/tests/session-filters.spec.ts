import { expect, test } from '@playwright/test'
import { demoCourses, sessionsListDemo } from '../src/renderer/src/panel/roster'
import {
  filterSessions,
  noSessionFilters,
  sortedSessionIds
} from '../src/renderer/src/panel/sessionFilters'

test.describe('sessionFilters', () => {
  test('keeps every session without filters', () => {
    expect(filterSessions(sessionsListDemo, noSessionFilters)).toHaveLength(sessionsListDemo.length)
  })

  test('filters by course', () => {
    const design = filterSessions(sessionsListDemo, {
      courseId: demoCourses[1].id,
      dateIds: null
    })
    expect(design.length).toBeGreaterThan(0)
    expect(design.every((session) => session.courseId === demoCourses[1].id)).toBe(true)
    expect(design.length).toBeLessThan(sessionsListDemo.length)
  })

  test('filters by date ids', () => {
    const ids = ['2026-11-10', '2026-11-05']
    const narrowed = filterSessions(sessionsListDemo, { courseId: '', dateIds: ids })
    expect(narrowed.map((session) => session.id).sort()).toEqual(ids.sort())
  })

  test('returns empty when course and dates do not overlap', () => {
    const narrowed = filterSessions(sessionsListDemo, {
      courseId: demoCourses[1].id,
      dateIds: ['2026-11-10']
    })
    expect(narrowed).toHaveLength(0)
  })

  test('sorts session ids chronologically for date presets', () => {
    const ids = sessionsListDemo.map((session) => session.id)
    expect(sortedSessionIds(ids).at(-3)).toBe('2026-11-06')
    expect(sortedSessionIds(ids).at(-1)).toBe('2026-11-10')
  })

  test('intersects preserved date range when the course does not include a date', () => {
    const narrowed = filterSessions(sessionsListDemo, {
      courseId: demoCourses[1].id,
      dateIds: ['2026-11-10', '2026-10-31']
    })
    expect(narrowed.map((session) => session.id)).toEqual(['2026-10-31'])
  })
})
