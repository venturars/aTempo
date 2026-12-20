import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Badge, Button, usePagination } from 'atempo-ui'
import { formatDateTime, formatTime } from '../lang/format'
import { useText } from '../lang/useText'
import { PagedListFooter } from '../navigation/PagedListFooter'
import { pageSize } from '../navigation/pageSize'
import { useSessionStore } from '../session/sessionStore'
import { classDayLabel } from '../student/classDate'
import { listCourseNotices, type CourseNotice } from './courseNoticesApi'
import { usePanelStore } from './panelStore'

type CourseNoticesState =
  | { kind: 'loading' }
  | { kind: 'ready'; notices: CourseNotice[] }
  | { kind: 'forbidden' }
  | { kind: 'error' }

// Los avisos viven solo en este componente: al salir de Hoy o de la sesión se descartan.
export function CourseNotices({
  courseId,
  demoMode,
  onSignedOut
}: {
  courseId: string
  demoMode: boolean
  onSignedOut: () => void
}): React.JSX.Element {
  const t = useText()
  const request = useRef<AbortController | null>(null)
  const [state, setState] = useState<CourseNoticesState>({ kind: 'loading' })

  const load = useCallback(() => {
    request.current?.abort()
    const pending = new AbortController()
    request.current = pending
    const sentSession = useSessionStore.getState().sessionVersion
    void listCourseNotices(courseId).then((result) => {
      if (
        useSessionStore.getState().sessionVersion !== sentSession ||
        (!demoMode && usePanelStore.getState().session?.courseId !== courseId)
      )
        return
      // Main avisa del 401 a una sola petición: vale aunque otra más nueva la haya sustituido.
      if (result.kind === 'signed-out') {
        onSignedOut()
        return
      }
      if (pending.signal.aborted) return
      setState(result)
    })
  }, [courseId, demoMode, onSignedOut])

  useEffect(() => {
    load()
    window.addEventListener('focus', load)
    return () => {
      window.removeEventListener('focus', load)
      request.current?.abort()
    }
  }, [load])

  function retry(): void {
    setState({ kind: 'loading' })
    load()
  }

  if (state.kind === 'forbidden') return <></>

  return (
    <section aria-labelledby="course-notices-title" className="card bg-base-100 shadow-sm">
      <div className="card-body gap-4">
        <h2 id="course-notices-title" className="text-lg font-medium">
          {t('panel.notices.title')}
        </h2>
        {state.kind === 'loading' ? (
          <p role="status" className="text-sm text-base-content/60">
            {t('panel.notices.loading')}
          </p>
        ) : null}
        {state.kind === 'error' ? (
          <Alert variant="soft" tone="error" role="alert">
            <span>{t('panel.notices.error')}</span>
            <Button size="sm" type="button" onClick={retry}>
              {t('panel.notices.retry')}
            </Button>
          </Alert>
        ) : null}
        {state.kind === 'ready' ? <NoticeList notices={state.notices} /> : null}
      </div>
    </section>
  )
}

export function NoticeList({ notices }: { notices: CourseNotice[] }): React.JSX.Element {
  const t = useText()
  const pages = usePagination(notices, pageSize)

  if (notices.length === 0) {
    return <p className="text-sm text-base-content/60">{t('panel.notices.empty')}</p>
  }

  return (
    <>
      <ul className="divide-y divide-base-content/4">
        {pages.items.map((notice) => (
          <li key={notice.id} className="flex flex-col gap-1 py-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium">{notice.studentName}</p>
              <Badge size="sm" variant="soft">
                {t(`panel.notices.kind.${notice.kind}`)}
              </Badge>
            </div>
            <p className="text-sm text-base-content/60">
              {notice.courseName} · {classDayLabel(notice.date)}
              {notice.arrivalTime === null
                ? ''
                : ` · ${t('panel.notices.arrival', { time: formatTime(notice.arrivalTime) })}`}
            </p>
            {notice.reason === null ? null : (
              <p className="text-sm break-words whitespace-pre-wrap">{notice.reason}</p>
            )}
            <p className="text-xs text-base-content/60">
              {t('panel.notices.received', {
                date: formatDateTime(new Date(notice.createdAt), {
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit'
                })
              })}
            </p>
          </li>
        ))}
      </ul>
      <PagedListFooter pages={pages} range="panel.notices.range" navigation="panel.notices.pages" />
    </>
  )
}
