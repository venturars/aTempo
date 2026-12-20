import { Badge, Button } from 'atempo-ui'
import { formatTime } from '../lang/format'
import { useText } from '../lang/useText'
import { Avatar } from './avatar'
import { markBadge, markLabel } from './marks'
import type { StatsSession } from './courseStats'
import { percentLabel } from './roster'

type StudentSummary = {
  id: string
  name: string
  percent: number | null
  absent: number
  late: number
}

export function MobileAttendance({
  students,
  sessions,
  sessionLabel,
  onOpenStudent
}: {
  students: StudentSummary[]
  sessions: StatsSession[]
  sessionLabel: (session: StatsSession) => string
  onOpenStudent: (studentId: string) => void
}): React.JSX.Element {
  const t = useText()
  return (
    <section
      className="mobile-attendance border-t border-base-content/4"
      aria-label={t('history.mobile.attendanceByStudent')}
    >
      {students.map((student) => (
        <details
          key={student.id}
          className="group border-b border-base-content/4 px-5 last:border-b-0"
        >
          <summary className="flex cursor-pointer list-none items-center gap-3 py-3">
            <Avatar name={student.name} compact />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{student.name}</span>
              <span className="mt-0.5 block text-sm text-base-content/60">
                {student.absent === 0
                  ? t('history.mobile.noAbsences')
                  : t('history.mobile.absences', { count: student.absent })}
                {student.late > 0 ? ` · ${t('history.mobile.lates', { count: student.late })}` : ''}
              </span>
            </span>
            <span className="text-sm font-medium tabular-nums text-base-content/50">
              {student.percent === null ? '—' : percentLabel(student.percent)}
            </span>
            <svg
              aria-hidden="true"
              className="size-4 shrink-0 text-base-content/50 group-open:rotate-180"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path d="m6 8 4 4 4-4" />
            </svg>
          </summary>
          <div className="flex flex-col gap-3 pb-4 pl-9">
            <ul
              className="divide-y divide-base-content/4"
              aria-label={t('history.mobile.sessionsOf', { name: student.name })}
            >
              {[...sessions].reverse().map((session) => {
                const row = session.rows[student.id]
                return (
                  <li key={session.id} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="text-sm">{sessionLabel(session)}</span>
                    <span className="inline-flex items-center gap-2">
                      {row && row.time !== '—' ? (
                        <time className="text-sm tabular-nums text-base-content/60">
                          {formatTime(row.time)}
                        </time>
                      ) : null}
                      <Badge {...(row ? markBadge[row.mark] : markBadge['sin-registro'])}>
                        {row ? markLabel(row.mark) : markLabel('sin-registro')}
                      </Badge>
                    </span>
                  </li>
                )
              })}
            </ul>
            <Button
              type="button"
              size="sm"
              className="w-fit"
              onClick={() => onOpenStudent(student.id)}
            >
              {t('history.mobile.viewProfile')}
            </Button>
          </div>
        </details>
      ))}
    </section>
  )
}
