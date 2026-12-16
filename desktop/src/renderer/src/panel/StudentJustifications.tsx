import { Badge, Button, usePagination } from 'atempo-ui'
import { useText } from '../lang/useText'
import { PagedListFooter } from '../navigation/PagedListFooter'
import { pageSize } from '../navigation/pageSize'
import {
  sessionDateLabel,
  sessionTitle,
  sessionWeekday,
  timeRangeLabel,
  type JustificationEntry
} from './roster'
import { downloadSampleJustification } from './sampleJustificationFile'

export function StudentJustifications({
  entries
}: {
  entries: JustificationEntry[]
}): React.JSX.Element {
  const t = useText()
  const pages = usePagination(entries, pageSize)

  return (
    <section aria-labelledby="student-justifications-title">
      <h2 id="student-justifications-title" className="py-3 text-base font-medium">
        {t('history.justifications.student.title')}
      </h2>
      {entries.length === 0 ? (
        <p className="pb-3 text-sm text-base-content/60">
          {t('history.justifications.student.empty')}
        </p>
      ) : (
        <>
          <ul className="divide-y divide-base-content/4">
            {pages.items.map((entry) => (
              <li
                key={entry.sessionId}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium">{sessionDateLabel(entry.sessionId)}</p>
                  <p className="flex flex-wrap items-center gap-2 text-sm text-base-content/60">
                    <span>{entry.reason}</span>
                    <Badge
                      size="sm"
                      variant="soft"
                      tone={entry.status === 'pend' ? undefined : 'success'}
                    >
                      {entry.status === 'pend'
                        ? t('history.justifications.pending')
                        : t('history.justifications.approved')}
                    </Badge>
                  </p>
                  <p className="text-sm text-base-content/60">
                    {sessionWeekday(entry.sessionId)} · {timeRangeLabel(entry.sessionTime)}
                  </p>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="w-fit shrink-0"
                  aria-label={t('history.justifications.student.download', {
                    reason: entry.reason,
                    date: sessionDateLabel(entry.sessionId)
                  })}
                  onClick={() =>
                    downloadSampleJustification(entry.name, sessionTitle(entry.sessionId))
                  }
                >
                  {t('panel.marks.download')}
                </Button>
              </li>
            ))}
          </ul>
          <PagedListFooter
            pages={pages}
            range="history.justifications.student.range"
            navigation="history.justifications.student.pages"
            className="border-t border-base-content/4 py-3"
          />
        </>
      )}
    </section>
  )
}
