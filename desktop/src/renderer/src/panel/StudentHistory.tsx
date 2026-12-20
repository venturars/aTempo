import { useRef, useState } from 'react'
import { Badge, Button, usePagination } from 'atempo-ui'
import { formatTime } from '../lang/format'
import { useText } from '../lang/useText'
import { PagedListFooter } from '../navigation/PagedListFooter'
import { pageSize } from '../navigation/pageSize'
import { markBadge, markLabel } from './marks'
import { sessionDateLabel, sessionWeekday, timeRangeLabel, type HistoryEntry } from './roster'

// Una sesión pasada sin marca se muestra sin registro, como en la tabla.
function shownMark({
  mark
}: HistoryEntry): Exclude<HistoryEntry['mark'], 'pendiente'> | 'sin-registro' {
  return mark === 'pendiente' ? 'sin-registro' : mark
}

export function StudentHistory({ entries }: { entries: HistoryEntry[] }): React.JSX.Element {
  const t = useText()
  const dialog = useRef<HTMLDialogElement>(null)
  const [document, setDocument] = useState<HistoryEntry | null>(null)
  const pages = usePagination(entries, pageSize)
  return (
    <section aria-labelledby="student-history-title">
      <h2 id="student-history-title" className="py-3 text-base font-medium">
        {t('history.title')}
      </h2>
      <ul className="divide-y divide-base-content/4">
        {pages.items.map((entry) => (
          <li key={entry.sessionId} className="flex flex-col gap-2 py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{sessionDateLabel(entry.date)}</p>
                <p className="text-sm text-base-content/60">
                  {sessionWeekday(entry.date)} · {timeRangeLabel(entry.sessionTime)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                {entry.time !== '—' ? (
                  <time className="text-sm tabular-nums text-base-content/70">
                    {formatTime(entry.time)}
                  </time>
                ) : null}
                <Badge {...markBadge[shownMark(entry)]}>{markLabel(shownMark(entry))}</Badge>
              </div>
            </div>
            {entry.just === 'pend' || entry.just === 'ok' ? (
              <button
                type="button"
                className="w-fit cursor-pointer text-left text-sm text-base-content/60 hover:text-base-content"
                onClick={() => {
                  setDocument(entry)
                  dialog.current?.showModal()
                }}
              >
                {entry.just === 'ok'
                  ? t('history.justificationApproved')
                  : t('history.justificationPending')}
              </button>
            ) : entry.just === 'no' ? (
              <p className="text-sm text-base-content/60">{t('history.noJustification')}</p>
            ) : null}
          </li>
        ))}
      </ul>
      <PagedListFooter
        pages={pages}
        range="history.range"
        navigation="history.pages"
        className="border-t border-base-content/4 py-3"
      />
      <dialog ref={dialog} className="modal" aria-labelledby="student-document-title">
        <div className="modal-box">
          <h2 id="student-document-title" className="text-lg font-medium">
            {t('history.documentTitle', { name: document?.name ?? '' })}
          </h2>
          {document ? (
            <p className="mt-2 text-sm text-base-content/70">
              {sessionDateLabel(document.date)} ·{' '}
              {document.just === 'ok' ? t('history.approved') : t('history.pendingReview')}
            </p>
          ) : null}
          <p className="mt-4 text-sm text-base-content/60">{t('history.sampleNotice')}</p>
          <div className="modal-action">
            <Button type="button" size="sm" onClick={() => dialog.current?.close()}>
              {t('common.close')}
            </Button>
          </div>
        </div>
      </dialog>
    </section>
  )
}
