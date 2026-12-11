import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { usePagination } from 'atempo-ui'
import { formatNumber, formatTime } from '../../lang/format'
import type { TextKey } from '../../lang/messages'
import { text, useText } from '../../lang/useText'
import { useSessionStore } from '../../session/sessionStore'
import { PagedListFooter } from '../../shared/PagedListFooter'
import { pageSize } from '../../shared/pageSize'
import { statusBadgeClass, statusLabelKey } from '../attendanceStatus'
import { StudentLayout } from '../StudentLayout'
import { useCurrentStudent, useStudentAccountsStore } from '../studentAccounts'
import { dateFromKey, formatShortDate, weekdayName } from '../studentDate'
import { type ClassEntry } from '../studentExample'
import { readNoticesFor, type NoticeKind, type StudentNotice } from '../notice/studentNotices'
import { HistoryFiltersBar } from './HistoryFiltersBar'
import {
  attendancePercentValue,
  filterHistory,
  historyDateRangeInvalid,
  noHistoryFilters,
  type HistoryFilters
} from './studentHistoryFilters'

const noticeLabelKey: Record<NoticeKind, TextKey> = {
  retraso: 'history.noticeKind.late',
  ausencia: 'history.noticeKind.absent'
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
  const historyLoadStatus = useStudentAccountsStore((state) => state.historyLoadStatus)
  const reloadAccounts = useStudentAccountsStore((state) => state.reloadAccounts)
  const studentEmail = useSessionStore((state) => (state.profile === 'student' ? state.email : null))
  const hasLocalAccount = useStudentAccountsStore(
    (state) => studentEmail !== null && state.findByEmail(studentEmail) !== undefined
  )
  const hasPendingArrivals = useStudentAccountsStore((state) =>
    state.pendingArrivals.some(({ email }) => email === studentEmail)
  )
  const readFailed = fixture === undefined && historyLoadStatus === 'readError'
  const migrationFailed = fixture === undefined && historyLoadStatus === 'migrationError'
  const content = (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">{t('history.title')}</h1>
      {fixture === 'carga' ? (
        <p className="panel-card rounded-box flex items-center gap-3 p-5" role="status">
          <span className="loading loading-spinner motion-reduce:animate-none" aria-hidden="true" />
          {t('history.loading')}
        </p>
      ) : fixture === 'error' || readFailed ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="alert alert-soft alert-error min-w-0 flex-1" role="alert">
            {t('history.loadError')}
          </p>
          {readFailed ? (
            <button type="button" className="btn btn-ghost" onClick={reloadAccounts}>
              {t('history.retry')}
            </button>
          ) : (
            <Link className="btn btn-ghost" to="/student/history" search={{}}>
              {t('history.retry')}
            </Link>
          )}
        </div>
      ) : (
        <>
          {migrationFailed && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="alert alert-soft alert-warning min-w-0 flex-1" role="alert">
                {t('history.migrationError')}
              </p>
              {hasPendingArrivals && (
                <button type="button" className="btn btn-ghost" onClick={reloadAccounts}>
                  {t('history.retry')}
                </button>
              )}
            </div>
          )}
          <HistoryContent empty={fixture === 'vacio'} />
        </>
      )}
    </>
  )

  if (readFailed && studentEmail !== null && !hasLocalAccount) {
    return (
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-8 sm:px-6 sm:py-10">
        {content}
      </main>
    )
  }

  return <StudentLayout>{content}</StudentLayout>
}

function HistoryContent({ empty }: { empty: boolean }): React.JSX.Element {
  const t = useText()
  const student = useCurrentStudent()
  const history = useMemo(
    () => (empty ? [] : student.history),
    [empty, student.history]
  )
  const notices = useMemo(
    () => (empty ? [] : readNoticesFor(student.email)),
    [empty, student.email]
  )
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
      {notices.length > 0 ? (
        <TableCard title={t('history.notices')}>
          <NoticesTable notices={notices} />
        </TableCard>
      ) : null}
    </>
  )
}

export function ClassesTable({ history }: { history: ClassEntry[] }): React.JSX.Element {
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
            <HistoryRow key={entry.date} entry={entry} />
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
          {pages.items.map((notice, index) => (
            <NoticeRow key={`${notice.date}-${index}`} notice={notice} />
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
        <span className={statusBadgeClass(entry.status)}>{t(statusLabelKey[entry.status])}</span>
      </td>
    </tr>
  )
}

function noticeDetail(notice: StudentNotice): string {
  const parts: string[] = []
  if (notice.arrival !== '') {
    parts.push(text('history.arrivalDetail', { time: formatTime(notice.arrival) }))
  }
  if (notice.reason !== '') parts.push(notice.reason)
  if (notice.attachmentName !== '') parts.push(notice.attachmentName)
  return parts.length === 0 ? '—' : parts.join(' · ')
}

function NoticeRow({ notice }: { notice: StudentNotice }): React.JSX.Element {
  const t = useText()
  return (
    <tr>
      <DateCell date={notice.date} />
      <td>
        <span className="badge badge-sm badge-soft badge-neutral">
          {t(noticeLabelKey[notice.kind])}
        </span>
      </td>
      <td className="truncate text-base-content/70" title={noticeDetail(notice)}>
        {noticeDetail(notice)}
      </td>
    </tr>
  )
}
