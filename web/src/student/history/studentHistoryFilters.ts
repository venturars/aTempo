import { countsAsAttendance, type AttendanceStatus } from '../attendanceStatus'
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

export function historyDateRangeInvalid(filters: HistoryFilters): boolean {
  return filters.from !== null && filters.to !== null && filters.from > filters.to
}

export function filterHistory<Entry extends ClassEntry>(
  entries: Entry[],
  filters: HistoryFilters
): Entry[] {
  if (historyDateRangeInvalid(filters)) return []
  return entries.filter((entry) => {
    if (filters.status !== '' && entry.status !== filters.status) return false
    if (filters.from !== null && entry.date < filters.from) return false
    if (filters.to !== null && entry.date > filters.to) return false
    return true
  })
}

// Llegar tarde cuenta como asistencia; ausente y justificado no. Justificado no entra en el %.
export function attendancePercentValue(history: ClassEntry[]): number | null {
  const eligible = history.filter((entry) => entry.status !== 'justificado')
  if (eligible.length === 0) return null
  const attended = eligible.filter((entry) => countsAsAttendance(entry.status)).length
  return Math.round((attended / eligible.length) * 100)
}
