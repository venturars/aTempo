import { Button } from 'atempo-ui'
import { useMemo } from 'react'
import { useText } from '../lang/useText'
import { DateFilter } from './DateFilter'
import { demoCourses, sessionsListDemo } from './roster'
import {
  noSessionFilters,
  sessionFiltersActive,
  sortedSessionIds,
  type SessionFilters
} from './sessionFilters'

export function SessionsFilters({
  filters,
  onChange
}: {
  filters: SessionFilters
  onChange: (filters: SessionFilters) => void
}): React.JSX.Element {
  const t = useText()
  const scoped = useMemo(
    () =>
      filters.courseId === ''
        ? sessionsListDemo
        : sessionsListDemo.filter((session) => session.courseId === filters.courseId),
    [filters.courseId]
  )
  const available = useMemo(() => sortedSessionIds(scoped.map((session) => session.id)), [scoped])
  const dates = filters.dateIds ?? available

  function sameIds(left: string[], right: string[]): boolean {
    if (left.length !== right.length) {
      return false
    }
    const orderedLeft = [...left].sort()
    const orderedRight = [...right].sort()
    return orderedLeft.every((id, index) => id === orderedRight[index])
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="field sm:w-56">
          <label htmlFor="sessions-filter-course">{t('panel.sessions.filters.course')}</label>
          <select
            id="sessions-filter-course"
            className="select w-full"
            value={filters.courseId}
            onChange={(event) =>
              onChange({
                courseId: event.target.value,
                dateIds: filters.dateIds
              })
            }
          >
            <option value="">{t('panel.sessions.filters.allCourses')}</option>
            {demoCourses.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <span className="text-sm font-medium">{t('panel.sessions.filters.dates')}</span>
          <DateFilter
            dates={dates}
            available={available}
            trackStats={false}
            onChange={(next) =>
              onChange({
                ...filters,
                dateIds: sameIds(next, available) ? null : next
              })
            }
          />
        </div>
      </div>
      {sessionFiltersActive(filters) ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="w-fit"
          onClick={() => onChange(noSessionFilters)}
        >
          {t('panel.sessions.filters.clear')}
        </Button>
      ) : null}
    </div>
  )
}
