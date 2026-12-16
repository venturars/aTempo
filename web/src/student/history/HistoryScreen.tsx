import { useEffect, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Alert, Badge, Button, buttonClassName, Spinner, usePagination } from 'atempo-ui'
import { formatNumber, formatTime } from '../../lang/format'
import type { TextKey } from '../../lang/messages'
import { text, useText } from '../../lang/useText'
import { useSessionStore } from '../../session/sessionStore'
import { PagedListFooter } from '../../shared/PagedListFooter'
import { pageSize } from '../../shared/pageSize'
import { statusBadgeProps, statusLabelKey } from '../attendanceStatus'
import { StudentLayout } from '../StudentLayout'
import { dateFromKey, formatShortDate, weekdayName } from '../studentDate'
import { type ClassEntry } from '../studentExample'
import { NoticesStatus } from '../notice/NoticesStatus'
import type { NoticeKind, StudentNotice } from '../notice/studentNotices'
import { useStudentNoticesStore } from '../notice/studentNoticesStore'
import { HistoryFiltersBar } from './HistoryFiltersBar'
import {
  useStudentAttendanceHistory,
  useStudentAttendancesStore,
  type StudentHistoryEntry
} from './studentAttendancesStore'
import {
  attendancePercentValue,
  filterHistory,
  historyDateRangeInvalid,
  noHistoryFilters,
  type HistoryFilters
} from './studentHistoryFilters'

const noticeLabelKey: Record<NoticeKind, TextKey> = {
  late: 'history.noticeKind.late',
  absence: 'history.noticeKind.absent'
}

function attendancePercent(history: ClassEntry[]): string {
  if (history.length === 0) return '—'
  const percent = attendancePercentValue(history)
  if (percent === null) return '—'
  const value = formatNumber(percent)
  return text('history.percent', { value })
}

export type HistoryFixture = 'carga' | 'vacio' | 'error'

export function HistoryScreen({ fixture }: { fixture?: HistoryFixture }): React.JSX.Element {
  const t = useText()
  const demoStudent = useSessionStore((state) => state.demoStudent)
  if (!demoStudent) {
    return (
      <StudentLayout>
        <p>{t('dashboard.subtitle.noClass')}</p>
      </StudentLayout>
    )
  }
  return (
    <StudentLayout>
      <h1 className="text-2xl font-semibold tracking-tight">{t('history.title')}</h1>
      {fixture === 'carga' ? (
        <HistoryLoading />
      ) : fixture === 'error' ? (
        <HistoryError>
          <Link className={buttonClassName({ variant: 'ghost' })} to="/student/history" search={{}}>
            {t('history.retry')}
          </Link>
        </HistoryError>
      ) : fixture === 'vacio' ? (
        <HistoryContent history={[]} />
      ) : (
        <LiveHistory />
      )}
    </StudentLayout>
  )
}

function LiveHistory(): React.JSX.Element {
  const t = useText()
  const sessionVersion = useSessionStore((state) => state.sessionVersion)
  const status = useStudentAttendancesStore((state) => state.status)
  const loadAttendances = useStudentAttendancesStore((state) => state.loadAttendances)
  const history = useStudentAttendanceHistory()
  const loadNotices = useStudentNoticesStore((state) => state.loadNotices)

  useEffect(() => {
    void loadAttendances()
  }, [loadAttendances, sessionVersion])

  useEffect(() => {
    void loadNotices()
  }, [loadNotices, sessionVersion])

  if (status === 'idle' || status === 'loading') return <HistoryLoading />
  if (status === 'error') {
    return (
      <HistoryError>
        <Button variant="ghost" type="button" onClick={() => void loadAttendances()}>
          {t('history.retry')}
        </Button>
      </HistoryError>
    )
  }
  return <HistoryContent history={history} noticesCard={<StudentNoticesCard />} />
}

function HistoryLoading(): React.JSX.Element {
  const t = useText()
  return (
    <p className="panel-card rounded-box flex items-center gap-3 p-5" role="status">
      <Spinner className="motion-reduce:animate-none" />
      {t('history.loading')}
    </p>
  )
}

function HistoryError({ children }: { children: React.ReactNode }): React.JSX.Element {
  const t = useText()
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Alert as="p" variant="soft" tone="error" className="min-w-0 flex-1" role="alert">
        {t('history.loadError')}
      </Alert>
      {children}
    </div>
  )
}

function HistoryContent({
  history,
  noticesCard
}: {
  history: StudentHistoryEntry[]
  noticesCard?: React.ReactNode
}): React.JSX.Element {
  const t = useText()
  const [filters, setFilters] = useState<HistoryFilters>(noHistoryFilters)
  const dateRangeInvalid = historyDateRangeInvalid(filters)
  const filteredHistory = useMemo(() => filterHistory(history, filters), [history, filters])
  const filterKey = `${filters.status}:${filters.from ?? ''}:${filters.to ?? ''}`
  const late = history.filter((entry) => entry.status === 'tarde').length
  const absent = history.filter((entry) => entry.status === 'ausente').length

  return (
    <>
      <section className="panel-card rounded-box" aria-label={t('history.totals')}>
        <dl className="grid grid-cols-3 divide-x">
          <Stat label={t('history.attendance')} value={attendancePercent(history)} />
          <Stat label={t('history.lateCount')} value={formatNumber(late)} />
          <Stat label={t('history.absentCount')} value={formatNumber(absent)} />
        </dl>
      </section>
      <section className="panel-card rounded-box p-5" aria-label={t('history.filters.panel')}>
        <HistoryFiltersBar filters={filters} onChange={setFilters} />
      </section>
      <TableCard title={t('history.classes')}>
        {history.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-base-content/60">{t('history.empty')}</p>
        ) : dateRangeInvalid ? (
          <p className="px-5 pb-5 text-sm text-error" role="alert">
            {t('history.filters.invalidRange')}
          </p>
        ) : filteredHistory.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-base-content/60" role="status">
            {t('history.filters.noMatch')}
          </p>
        ) : (
          <ClassesTable key={filterKey} history={filteredHistory} />
        )}
      </TableCard>
      {noticesCard}
    </>
  )
}

// Una lista vacía no enseña la tarjeta; la carga y el fallo, sí.
function StudentNoticesCard(): React.JSX.Element | null {
  const t = useText()
  const notices = useStudentNoticesStore((state) => state.notices)
  const status = useStudentNoticesStore((state) => state.status)

  if (status === 'ready' && notices.length === 0) return null
  return (
    <TableCard title={t('history.notices')}>
      {status === 'ready' ? (
        <NoticesTable notices={notices} />
      ) : (
        <div className="px-5 pb-5">
          <NoticesStatus />
        </div>
      )}
    </TableCard>
  )
}

export function ClassesTable({ history }: { history: StudentHistoryEntry[] }): React.JSX.Element {
  const t = useText()
  const pages = usePagination(history, pageSize)
  return (
    <>
      <table className="table panel-table table-fixed">
        <TableColumns />
        <thead>
          <tr>
            <th scope="col">{t('history.column.date')}</th>
            <th scope="col">{t('history.column.arrival')}</th>
            <th scope="col">{t('history.column.status')}</th>
          </tr>
        </thead>
        <tbody>
          {pages.items.map((entry) => (
            <HistoryRow key={entry.sessionId} entry={entry} />
          ))}
        </tbody>
      </table>
      <PagedListFooter
        pages={pages}
        range="history.classesRange"
        navigation="history.classesPages"
        className="border-hairline border-t px-5 py-3"
      />
    </>
  )
}

export function NoticesTable({ notices }: { notices: StudentNotice[] }): React.JSX.Element {
  const t = useText()
  const pages = usePagination(notices, pageSize)
  return (
    <>
      <table className="table panel-table table-fixed">
        <TableColumns />
        <thead>
          <tr>
            <th scope="col">{t('history.column.date')}</th>
            <th scope="col">{t('history.column.kind')}</th>
            <th scope="col">{t('history.column.detail')}</th>
          </tr>
        </thead>
        <tbody>
          {pages.items.map((notice) => (
            <NoticeRow key={notice.id} notice={notice} />
          ))}
        </tbody>
      </table>
      <PagedListFooter
        pages={pages}
        range="history.noticesRange"
        navigation="history.noticesPages"
        className="border-hairline border-t px-5 py-3"
      />
    </>
  )
}

function Stat({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="border-hairline flex flex-col gap-1 px-4 py-4 sm:px-5">
      <dt className="text-meta text-base-content/60">{label}</dt>
      <dd className="text-2xl font-semibold tabular-nums tracking-tight">{value}</dd>
    </div>
  )
}

function TableCard({
  title,
  children
}: {
  title: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="panel-card overflow-hidden rounded-box">
      <h2 className="px-5 pt-5 pb-3 text-lg font-medium">{title}</h2>
      <div className="overflow-x-auto">{children}</div>
    </section>
  )
}

// Las dos tablas reparten igual el ancho, así las columnas caen en el mismo sitio.
function TableColumns(): React.JSX.Element {
  return (
    <colgroup>
      <col className="w-[44%]" />
      <col className="w-[24%]" />
      <col className="w-[32%]" />
    </colgroup>
  )
}

function DateCell({ date }: { date: string }): React.JSX.Element {
  useText()
  const day = dateFromKey(date)
  return (
    <td>
      <span className="font-medium">{formatShortDate(day)}</span>
      <span className="ml-2 hidden text-base-content/50 sm:inline">{weekdayName(day)}</span>
    </td>
  )
}

function HistoryRow({ entry }: { entry: ClassEntry }): React.JSX.Element {
  const t = useText()
  return (
    <tr>
      <DateCell date={entry.date} />
      <td className="tabular-nums text-base-content/70">
        {entry.arrival === null ? (
          <span className="text-base-content/35">—</span>
        ) : (
          formatTime(entry.arrival)
        )}
      </td>
      <td>
        <Badge {...statusBadgeProps(entry.status)}>{t(statusLabelKey[entry.status])}</Badge>
      </td>
    </tr>
  )
}

function noticeDetail(notice: StudentNotice): string {
  const parts: string[] = []
  if (notice.arrivalTime !== null) {
    parts.push(text('history.arrivalDetail', { time: formatTime(notice.arrivalTime) }))
  }
  if (notice.reason !== null) parts.push(notice.reason)
  return parts.length === 0 ? '—' : parts.join(' · ')
}

function NoticeRow({ notice }: { notice: StudentNotice }): React.JSX.Element {
  const t = useText()
  return (
    <tr>
      <DateCell date={notice.date} />
      <td>
        <Badge size="sm" variant="soft" tone="neutral">
          {t(noticeLabelKey[notice.kind])}
        </Badge>
      </td>
      <td className="truncate text-base-content/70" title={noticeDetail(notice)}>
        {noticeDetail(notice)}
      </td>
    </tr>
  )
}
