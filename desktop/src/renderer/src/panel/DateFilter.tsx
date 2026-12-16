import { useId, useRef, useState } from 'react'
import { DayPicker, type DateRange } from 'react-day-picker'
import 'react-day-picker/style.css'
import { Badge, Button } from 'atempo-ui'
import { calendarLocale, formatDate } from '../lang/format'
import { useText } from '../lang/useText'
import { usePanelStore } from './panelStore'

const parseDate = (date: string): Date => new Date(`${date}T12:00:00`)
const dateKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

function rangeDates(range: DateRange | undefined): string[] {
  if (!range?.from) return []
  const dates: string[] = []
  const cursor = parseDate(dateKey(range.from))
  const end = parseDate(dateKey(range.to ?? range.from))
  while (cursor <= end) {
    dates.push(dateKey(cursor))
    cursor.setDate(cursor.getDate() + 1)
  }
  return dates
}

function chronologicalIds(ids: readonly string[]): string[] {
  return [...ids].sort()
}

export function DateFilter({
  dates,
  available,
  onChange,
  trackStats = true
}: {
  dates: string[]
  available: string[]
  onChange: (dates: string[]) => void
  trackStats?: boolean
}): React.JSX.Element {
  const t = useText()
  const id = useId()
  const popover = useRef<HTMLDivElement>(null)
  const setAppliedMode = usePanelStore((state) => state.setStatsDateMode)
  const [draft, setDraft] = useState(dates)
  const [range, setRange] = useState<DateRange | undefined>()
  const ordered = [...dates].sort()
  const format = (date: string): string =>
    formatDate(parseDate(date), { day: 'numeric', month: 'short' })
  const label =
    dates.length === 1
      ? format(ordered[0])
      : t('dateFilter.range', { start: format(ordered[0]), end: format(ordered.at(-1)!) })
  const bounds = chronologicalIds(available)
  const fallback = ordered[0] ?? bounds[0] ?? dateKey(new Date())
  const startMonth = parseDate(bounds[0] ?? fallback)
  const endMonth = parseDate(bounds.at(-1) ?? fallback)
  const defaultMonth = parseDate(ordered[0] ?? bounds.at(-1) ?? fallback)
  const spansMonths =
    startMonth.getFullYear() !== endMonth.getFullYear() ||
    startMonth.getMonth() !== endMonth.getMonth()

  function preset(next: string[]): void {
    const nextRange = { from: parseDate(next[0]), to: parseDate(next.at(-1)!) }
    setDraft(rangeDates(nextRange))
    setRange(nextRange)
  }

  return (
    <div className="date-filter">
      <Badge
        as="button"
        type="button"
        popoverTarget={id}
        aria-haspopup="dialog"
        aria-label={t('dateFilter.triggerLabel', { dates: label })}
        variant="soft"
        size="sm"
        className="date-trigger"
        style={{ anchorName: '--attendance-dates' }}
        onClick={() => preset(dates)}
      >
        <svg
          aria-hidden="true"
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <rect x="3" y="5" width="18" height="16" rx="1" />
          <path d="M7 2v6m10-6v6M3 11h18" />
        </svg>
        <span>{label}</span>
      </Badge>
      <div
        id={id}
        ref={popover}
        popover="auto"
        role="dialog"
        aria-label={t('dateFilter.chooseDates')}
        className="dropdown date-popover"
        style={{ positionAnchor: '--attendance-dates' }}
      >
        <div className="flex justify-center py-1">
          <DayPicker
            className="react-day-picker"
            locale={calendarLocale()}
            mode="range"
            hideNavigation={!spansMonths}
            disableNavigation={!spansMonths}
            startMonth={startMonth}
            endMonth={endMonth}
            defaultMonth={defaultMonth}
            selected={range}
            onSelect={(next, day) => {
              const selection = range?.from && range?.to ? { from: day } : next
              setRange(selection)
              setDraft(rangeDates(selection))
            }}
          />
        </div>
        <div className="date-presets px-3 py-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => preset(bounds)}>
            {t('dateFilter.allHistory')}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => preset(bounds.slice(-3))}>
            {t('dateFilter.lastThreeSessions')}
          </Button>
        </div>
        <div className="flex items-center justify-end gap-3 px-3 py-3">
          <Button
            type="button"
            size="sm"
            tone="primary"
            disabled={!draft.length}
            onClick={() => {
              onChange([...draft].sort())
              if (trackStats) {
                setAppliedMode('range')
              }
              popover.current?.hidePopover()
            }}
          >
            {t('dateFilter.apply')}
          </Button>
        </div>
      </div>
    </div>
  )
}
