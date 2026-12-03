import { useText } from '../../lang/useText'
import type { TextKey } from '../../lang/messages'
import { DayField } from '../notice/DayField'
import { dateFromKey, dateKey } from '../studentDate'
import type { AttendanceStatus } from '../attendanceStatus'
import {
  historyFiltersActive,
  noHistoryFilters,
  type HistoryFilters,
  type HistoryStatusFilter
} from './studentHistoryFilters'

const statusOptions: { id: HistoryStatusFilter; labelKey: TextKey }[] = [
  { id: '', labelKey: 'history.filters.allStatuses' },
  { id: 'presente', labelKey: 'attendance.status.present' },
  { id: 'tarde', labelKey: 'attendance.status.late' },
  { id: 'ausente', labelKey: 'attendance.status.absent' },
  { id: 'justificado', labelKey: 'attendance.status.justified' }
]

// Calendario por defecto al elegir fechas del historial (demo en octubre–noviembre 2026).
const defaultHistoryCalendarDay = dateFromKey('2026-10-15')

export function HistoryFiltersBar({
  filters,
  onChange
}: {
  filters: HistoryFilters
  onChange: (filters: HistoryFilters) => void
}): React.JSX.Element {
  const t = useText()

  function setStatus(status: HistoryStatusFilter): void {
    onChange({ ...filters, status })
  }

  function setFrom(day: Date): void {
    onChange({ ...filters, from: dateKey(day) })
  }

  function setTo(day: Date): void {
    onChange({ ...filters, to: dateKey(day) })
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="field">
        <label htmlFor="history-filter-status">{t('history.filters.status')}</label>
        <select
          id="history-filter-status"
          className="select w-full"
          value={filters.status}
          onChange={(event) => setStatus(event.target.value as AttendanceStatus | '')}
        >
          {statusOptions.map((option) => (
            <option key={option.id || 'all'} value={option.id}>
              {t(option.labelKey)}
            </option>
          ))}
        </select>
      </div>
      <h3 className="text-sm font-medium text-base-content/80">{t('history.filters.dateRange')}</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <DateBound
          id="history-filter-from"
          label={t('history.filters.from')}
          bound={filters.from}
          onChange={setFrom}
          onClear={() => onChange({ ...filters, from: null })}
        />
        <DateBound
          id="history-filter-to"
          label={t('history.filters.to')}
          bound={filters.to}
          onChange={setTo}
          onClear={() => onChange({ ...filters, to: null })}
        />
      </div>
      {historyFiltersActive(filters) ? (
        <button
          type="button"
          className="btn btn-ghost w-fit"
          onClick={() => onChange(noHistoryFilters)}
        >
          {t('history.filters.clear')}
        </button>
      ) : null}
    </div>
  )
}

function DateBound({
  id,
  label,
  bound,
  onChange,
  onClear
}: {
  id: string
  label: string
  bound: string | null
  onChange: (day: Date) => void
  onClear: () => void
}): React.JSX.Element {
  const t = useText()
  const displayDay = bound === null ? defaultHistoryCalendarDay : dateFromKey(bound)
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="field-row">
        <DayField id={id} day={displayDay} onChange={onChange} allowPastDates />
        {bound !== null ? (
          <button type="button" className="btn btn-ghost shrink-0" onClick={onClear}>
            {t('history.filters.clearBound')}
          </button>
        ) : null}
      </div>
    </div>
  )
}