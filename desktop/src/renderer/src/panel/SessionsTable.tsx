import { usePagination } from 'atempo-ui'
import { useText } from '../lang/useText'
import { PagedListFooter } from '../navigation/PagedListFooter'
import { pageSize } from '../navigation/pageSize'
import { usePanelStore } from './panelStore'
import {
  percentLabel,
  rowsWithMarks,
  sessionCounts,
  sessionDateLabel,
  sessionShortWeekday,
  type ClassSession
} from './roster'

export function SessionsTable({ sessions }: { sessions: ClassSession[] }): React.JSX.Element {
  const openClass = usePanelStore((state) => state.openClass)
  const sessionMarks = usePanelStore((state) => state.sessionMarks)
  const sessionsPage = usePagination(sessions, pageSize)
  const t = useText()

  return (
    <section className="card w-full overflow-hidden bg-base-100 shadow-sm">
      <div className="overflow-x-auto">
        <table className="table table-spread min-w-[40rem]">
          <colgroup>
            <col className="w-[20%]" />
            <col className="w-[28%]" />
            <col className="w-[16%]" />
            <col className="w-[12%]" />
            <col className="w-[12%]" />
            <col className="w-[12%]" />
          </colgroup>
          <thead>
            <tr>
              <th colSpan={6} scope="colgroup" className="text-center">
                {t('panel.sessions.students')}
              </th>
            </tr>
            <tr>
              <th scope="col">{t('panel.sessions.date')}</th>
              <th scope="col">{t('panel.sessions.course')}</th>
              <th scope="col" className="text-center">
                {t('panel.sessions.attendance')}
              </th>
              <th scope="col" className="text-center">
                {t('panel.counts.present')}
              </th>
              <th scope="col" className="text-center">
                {t('panel.counts.late')}
              </th>
              <th scope="col" className="text-center">
                {t('panel.counts.absent')}
              </th>
            </tr>
          </thead>
          <tbody>
            {sessionsPage.items.map((session) => {
              const rows = rowsWithMarks(session.rows, sessionMarks[session.id])
              const counts = session.rows === null ? null : sessionCounts(rows)
              const linked = !session.cancel && counts !== null
              const attendance = session.cancel
                ? t('panel.sessions.cancelled')
                : counts === null
                  ? '—'
                  : attendanceShare(counts)
              return (
                <tr
                  key={session.id}
                  className={linked ? 'cursor-pointer hover-grey [&_*]:cursor-pointer' : undefined}
                  onClick={linked ? () => openClass(session.id) : undefined}
                >
                  <td className="whitespace-nowrap">
                    <button
                      type="button"
                      className="cursor-pointer text-left disabled:cursor-default disabled:opacity-50"
                      disabled={!linked}
                      onClick={() => openClass(session.id)}
                    >
                      <SessionDate id={session.id} strong />
                    </button>
                  </td>
                  <td className="truncate text-base-content/80" title={session.courseName}>
                    {session.courseName}
                  </td>
                  <td className="text-center tabular-nums text-base-content/50">{attendance}</td>
                  <td className="text-center">
                    {counts === null ? (
                      <span className="text-base-content/50">—</span>
                    ) : (
                      <SessionCount value={counts.p} tone="muted" />
                    )}
                  </td>
                  <td className="text-center">
                    {counts === null ? '—' : <SessionCount value={counts.r} tone="warning" />}
                  </td>
                  <td className="text-center">
                    {counts === null ? '—' : <SessionCount value={counts.a} tone="error" />}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <PagedListFooter
        pages={sessionsPage}
        range="panel.sessions.range"
        navigation="panel.sessions.pages"
        className="border-t border-base-content/4 px-5 py-3"
      />
    </section>
  )
}

function SessionDate({ id, strong = false }: { id: string; strong?: boolean }): React.JSX.Element {
  return (
    <>
      <span className="inline-block w-8 text-base-content/60">{sessionShortWeekday(id)}</span>{' '}
      <span className={strong ? 'font-medium' : undefined}>{sessionDateLabel(id)}</span>
    </>
  )
}

function attendanceShare(counts: { p: number; r: number; a: number }): string {
  const total = counts.p + counts.r + counts.a
  if (total === 0) {
    return '—'
  }
  return percentLabel(Math.round(((counts.p + counts.r) / total) * 100))
}

function SessionCount({
  value,
  tone
}: {
  value: number
  tone: 'plain' | 'muted' | 'warning' | 'error'
}): React.JSX.Element {
  const color =
    value === 0
      ? 'text-base-content/30'
      : tone === 'warning'
        ? 'text-warning'
        : tone === 'error'
          ? 'font-semibold text-error'
          : tone === 'muted'
            ? 'text-base-content/50'
            : 'text-base-content'
  return <span className={`tabular-nums ${color}`}>{value}</span>
}
