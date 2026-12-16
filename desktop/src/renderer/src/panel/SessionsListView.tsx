import { Button } from 'atempo-ui'
import { useMemo, useState } from 'react'
import { clockTime, dayOf } from '../api/isoTime'
import { formatCivilDate, formatTime } from '../lang/format'
import { useText } from '../lang/useText'
import { usePanelStore } from './panelStore'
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

export function PlannedSessionPicker(): React.JSX.Element | null {
  const t = useText()
  const sessions = usePanelStore((state) => state.sessions)
  const selectedId = usePanelStore((state) => state.selectedSessionId)
  const selectSession = usePanelStore((state) => state.selectSession)
  const selected = sessions.find(({ id }) => id === selectedId)
  if (selected === undefined) return null

  const day = dayOf(selected.startsAt)
  const dates = [...new Set(sessions.map(({ startsAt }) => dayOf(startsAt)))].sort()
  const choices = sessions.filter(({ startsAt }) => dayOf(startsAt) === day)

  return (
    <div className="flex flex-wrap gap-4 rounded-box bg-base-100 px-5 py-4">
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">{t('panel.sessions.date')}</span>
        <select
          className="select"
          value={day}
          onChange={({ currentTarget }) => {
            const first = sessions.find(({ startsAt }) => dayOf(startsAt) === currentTarget.value)
            if (first !== undefined) void selectSession(first.id)
          }}
        >
          {dates.map((date) => (
            <option key={date} value={date}>
              {formatCivilDate(date)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">{t('panel.sessions.course')}</span>
        <select
          className="select"
          value={selected.id}
          onChange={(event) => void selectSession(event.currentTarget.value)}
        >
          {choices.map(({ id, startsAt, courseName, room }) => (
            <option key={id} value={id}>
              {formatTime(clockTime(startsAt))} · {courseName} · {room}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
