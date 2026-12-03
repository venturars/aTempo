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

function startOfToday(): Date {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return today
}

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

  function beginFrom(): void {
    onChange({ ...filters, from: dateKey(startOfToday()) })
  }

  function beginTo(): void {
    onChange({ ...filters, to: dateKey(startOfToday()) })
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
          pickLabel={t('history.filters.pickFrom')}
          onBegin={beginFrom}
          onChange={setFrom}
          onClear={() => onChange({ ...filters, from: null })}
        />
        <DateBound
          id="history-filter-to"
          label={t('history.filters.to')}
          bound={filters.to}
          pickLabel={t('history.filters.pickTo')}
          onBegin={beginTo}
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
  pickLabel,
  onBegin,
  onChange,
  onClear
}: {
  id: string
  label: string
  bound: string | null
  pickLabel: string
  onBegin: () => void
  onChange: (day: Date) => void
  onClear: () => void
}): React.JSX.Element {
  const t = useText()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {bound === null ? (
        <button id={id} type="button" className="input field-button" onClick={onBegin}>
          {pickLabel}
        </button>
      ) : (
        <div className="field-row">
          <DayField id={id} day={dateFromKey(bound)} onChange={onChange} />
          <button type="button" className="btn btn-ghost shrink-0" onClick={onClear}>
            {t('history.filters.clearBound')}
          </button>
        </div>
      )}
    </div>
  )
}