import { expect, test } from '@playwright/test'
import { exampleStudent } from '../../web/src/student/studentExample'
import { attendancePercentValue } from '../../web/src/student/history/HistoryScreen'
import {
  filterHistory,
  historyDateRangeInvalid,
  historyFiltersActive,
  noHistoryFilters
} from '../../web/src/student/history/studentHistoryFilters'

test.describe('historyFilters', () => {
  const history = exampleStudent.history

  test('keeps every class without filters', () => {
    expect(filterHistory(history, noHistoryFilters)).toHaveLength(history.length)
    expect(historyFiltersActive(noHistoryFilters)).toBe(false)
  })

  test('filters by status', () => {
    const late = filterHistory(history, { ...noHistoryFilters, status: 'tarde' })
    expect(late.every((entry) => entry.status === 'tarde')).toBe(true)
    expect(late.length).toBeGreaterThan(0)
    expect(late.length).toBeLessThan(history.length)

    const justified = filterHistory(history, { ...noHistoryFilters, status: 'justificado' })
    expect(justified).toHaveLength(1)
    expect(justified[0]?.status).toBe('justificado')
  })

  test('filters by date range', () => {
    const narrowed = filterHistory(history, {
      ...noHistoryFilters,
      from: '2026-11-05',
      to: '2026-11-09'
    })
    expect(
      narrowed.every((entry) => entry.date >= '2026-11-05' && entry.date <= '2026-11-09')
    ).toBe(true)
    expect(narrowed.length).toBeGreaterThan(0)
    expect(narrowed.length).toBeLessThan(history.length)
  })

  test('rejects an inverted date range', () => {
    const inverted = { status: '' as const, from: '2026-11-20', to: '2026-11-05' }
    expect(historyDateRangeInvalid(inverted)).toBe(true)
    expect(filterHistory(history, inverted)).toHaveLength(0)
  })

  test('filters with only a start date', () => {
    const narrowed = filterHistory(history, { ...noHistoryFilters, from: '2026-11-06' })
    expect(narrowed.every((entry) => entry.date >= '2026-11-06')).toBe(true)
    expect(narrowed.length).toBeGreaterThan(0)
  })

  test('filters with only an end date', () => {
    const narrowed = filterHistory(history, { ...noHistoryFilters, to: '2026-11-05' })
    expect(narrowed.every((entry) => entry.date <= '2026-11-05')).toBe(true)
    expect(narrowed.length).toBeGreaterThan(0)
  })

  test('excludes justified classes from attendance percent', () => {
    expect(history.some((entry) => entry.status === 'justificado')).toBe(true)
    expect(attendancePercentValue(history)).toBe(83)
    const onlyJustified = [{ date: '2026-11-01', arrival: null, status: 'justificado' as const }]
    expect(attendancePercentValue(onlyJustified)).toBeNull()
  })

  test('combines status and date filters', () => {
    const narrowed = filterHistory(history, {
      status: 'presente',
      from: '2026-11-03',
      to: '2026-11-10'
    })
    expect(narrowed.every((entry) => entry.status === 'presente')).toBe(true)
    expect(narrowed.map((entry) => entry.date).sort()).toEqual([
      '2026-11-03',
      '2026-11-05',
      '2026-11-10'
    ])
  })
})
