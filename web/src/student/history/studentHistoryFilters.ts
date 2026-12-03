import type { AttendanceStatus } from '../attendanceStatus'
import type { ClassEntry } from '../studentExample'

export type HistoryStatusFilter = '' | AttendanceStatus

export type HistoryFilters = {
  status: HistoryStatusFilter
  from: string | null
  to: string | null
}

export const noHistoryFilters: HistoryFilters = { status: '', from: null, to: null }

export function historyFiltersActive(filters: HistoryFilters): boolean {
  return filters.status !== '' || filters.from !== null || filters.to !== null
}

export function filterHistory(entries: ClassEntry[], filters: HistoryFilters): ClassEntry[] {
  return entries.filter((entry) => {
    if (filters.status !== '' && entry.status !== filters.status) return false
    if (filters.from !== null && entry.date < filters.from) return false
    if (filters.to !== null && entry.date > filters.to) return false
    return true
  })
}