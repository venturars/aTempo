import { Button } from 'atempo-ui'
import { useMemo, useState } from 'react'
import { useText } from '../lang/useText'
import { SessionsFilters } from './SessionsFilters'
import { SessionsTable } from './SessionsTable'
import { sessionsListDemo } from './roster'
import {
  filterSessions,
  noSessionFilters,
  sessionFiltersActive,
  type SessionFilters
} from './sessionFilters'

export function SessionsListView(): React.JSX.Element {
  const t = useText()
  const [filters, setFilters] = useState<SessionFilters>(noSessionFilters)
  const filtered = useMemo(() => filterSessions(sessionsListDemo, filters), [filters])
  const filterKey = `${filters.courseId}:${filters.dateIds?.join(',') ?? 'all'}`

  return (
    <div className="flex flex-col gap-4">
      <SessionsFilters filters={filters} onChange={setFilters} />
      {filtered.length === 0 ? (
        <div className="card bg-base-100 px-5 py-4 shadow-sm">
          <p className="text-sm text-base-content/60">{t('panel.sessions.filters.noMatch')}</p>
          {sessionFiltersActive(filters) ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-3"
              onClick={() => setFilters(noSessionFilters)}
            >
              {t('panel.sessions.filters.clear')}
            </Button>
          ) : null}
        </div>
      ) : (
        <SessionsTable key={filterKey} sessions={filtered} />
      )}
    </div>
  )
}
