import type { ClassSession } from './roster'

export type SessionFilters = {
  courseId: string
  dateIds: string[] | null
}

export const noSessionFilters: SessionFilters = { courseId: '', dateIds: null }

export function sortedSessionIds(ids: readonly string[]): string[] {
  return [...ids].sort()
}

export function filterSessions(
  sessions: readonly ClassSession[],
  filters: SessionFilters
): ClassSession[] {
  return sessions.filter((session) => {
    if (filters.courseId !== '' && session.courseId !== filters.courseId) {
      return false
    }
    if (
      filters.dateIds !== null &&
      filters.dateIds.length > 0 &&
      !filters.dateIds.includes(session.id)
    ) {
      return false
    }
    return true
  })
}

export function sessionFiltersActive(filters: SessionFilters): boolean {
  return filters.courseId !== '' || filters.dateIds !== null
}
