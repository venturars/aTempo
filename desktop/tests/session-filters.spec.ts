import { expect, test } from '@playwright/test'
import { classSessions, demoCourses } from '../src/renderer/src/panel/roster'
import { filterSessions, noSessionFilters } from '../src/renderer/src/panel/sessionFilters'

test.describe('sessionFilters', () => {
  test('keeps every session without filters', () => {
    expect(filterSessions(classSessions, noSessionFilters)).toHaveLength(classSessions.length)
  })

  test('filters by course', () => {
    const design = filterSessions(classSessions, {
      courseId: demoCourses[1].id,
      dateIds: null
    })
    expect(design.length).toBeGreaterThan(0)
    expect(design.every((session) => session.courseId === demoCourses[1].id)).toBe(true)
    expect(design.length).toBeLessThan(classSessions.length)
  })

  test('filters by date ids', () => {
    const ids = ['2026-11-10', '2026-11-05']
    const narrowed = filterSessions(classSessions, { courseId: '', dateIds: ids })
    expect(narrowed.map((session) => session.id).sort()).toEqual(ids.sort())
  })

  test('returns empty when course and dates do not overlap', () => {
    const narrowed = filterSessions(classSessions, {
      courseId: demoCourses[1].id,
      dateIds: ['2026-11-10']
    })
    expect(narrowed).toHaveLength(0)
  })
})
