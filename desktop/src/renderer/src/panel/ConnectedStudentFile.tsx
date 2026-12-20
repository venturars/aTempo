import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Button, Spinner } from 'atempo-ui'
import { useText } from '../lang/useText'
import { useSessionStore } from '../session/sessionStore'
import { NoticeList } from './CourseNotices'
import { listCourseNotices, type CourseNotice } from './courseNoticesApi'
import { getStudentStats, type CourseStats } from './courseStats'
import { useCourseStatsStore } from './courseStatsStore'
import { usePanelStore } from './panelStore'
import { percentLabel } from './roster'
import { StatWell } from './StatWell'
import { StudentHistory } from './StudentHistory'

type NoticesState =
  | { kind: 'loading' }
  | { kind: 'ready'; notices: CourseNotice[] }
  | { kind: 'forbidden' }
  | { kind: 'error' }

export function ConnectedStudentFile({
  stats,
  studentId,
  onSignedOut
}: {
  stats: CourseStats
  studentId: string
  onSignedOut: () => void
}): React.JSX.Element {
  const t = useText()
  const courseId = useCourseStatsStore((state) => state.courseId)
  const dates = usePanelStore((state) => state.statsDates)
  const name = stats.students.find((student) => student.id === studentId)?.name ?? ''
  const summary = getStudentStats(stats, studentId, dates)
  const history = summary.history.map((item) => ({ ...item, name, just: 'none' as const }))

  return (
    <section className="card overflow-hidden bg-base-100 shadow-sm">
      <div className="card-body">
        <div className="grid grid-cols-3 gap-3">
          <StatWell
            value={summary.percent === null ? '—' : percentLabel(summary.percent)}
            label={t('panel.student.attendance')}
          />
          <StatWell value={String(summary.late)} label={t('panel.counts.late')} muteZero={false} />
          <StatWell
            value={String(summary.absent)}
            label={t('panel.student.absences')}
            muteZero={false}
          />
        </div>
      </div>
      <div className="border-t border-base-content/4 px-5 py-2">
        <StudentHistory entries={history} />
      </div>
      {courseId !== null ? (
        <StudentNotices courseId={courseId} studentId={studentId} onSignedOut={onSignedOut} />
      ) : null}
    </section>
  )
}

// Los avisos viven solo en este componente: al salir de la ficha se descartan.
function StudentNotices({
  courseId,
  studentId,
  onSignedOut
}: {
  courseId: string
  studentId: string
  onSignedOut: () => void
}): React.JSX.Element | null {
  const t = useText()
  const request = useRef<AbortController | null>(null)
  const [state, setState] = useState<NoticesState>({ kind: 'loading' })

  const load = useCallback(() => {
    request.current?.abort()
    const pending = new AbortController()
    request.current = pending
    const sentSession = useSessionStore.getState().sessionVersion
    void listCourseNotices(courseId).then((result) => {
      if (useSessionStore.getState().sessionVersion !== sentSession) return
      // Main avisa del 401 a una sola petición: vale aunque otra más nueva la haya sustituido.
      if (result.kind === 'signed-out') {
        onSignedOut()
        return
      }
      if (!pending.signal.aborted) setState(result)
    })
  }, [courseId, onSignedOut])

  useEffect(() => {
    load()
    return () => request.current?.abort()
  }, [load])

  function retry(): void {
    setState({ kind: 'loading' })
    load()
  }

  if (state.kind === 'forbidden') return null

  return (
    <section
      aria-labelledby="student-notices-title"
      className="border-t border-base-content/4 px-5 py-2"
    >
      <h2 id="student-notices-title" className="py-3 text-base font-medium">
        {t('panel.notices.title')}
      </h2>
      {state.kind === 'loading' ? <Spinner label={t('panel.notices.loading')} /> : null}
      {state.kind === 'error' ? (
        <Alert variant="soft" tone="error" role="alert">
          <span>{t('panel.notices.error')}</span>
          <Button size="sm" type="button" onClick={retry}>
            {t('panel.notices.retry')}
          </Button>
        </Alert>
      ) : null}
      {state.kind === 'ready' ? (
        <NoticeList notices={state.notices.filter((notice) => notice.studentId === studentId)} />
      ) : null}
    </section>
  )
}
