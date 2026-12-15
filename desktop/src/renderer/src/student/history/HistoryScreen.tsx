import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { Alert, Button, textLinkClassName } from 'atempo-ui'
import { clockTime } from '../../api/isoTime'
import { formatTime } from '../../lang/format'
import { useText } from '../../lang/useText'
import { markClass } from '../../login/trimesterExample'
import { useSessionStore } from '../../session/sessionStore'
import { statusLabelKey } from '../attendanceStatus'
import { classDayLabel } from '../classDate'
import { NoStudentSession } from '../NoStudentSession'
import { useCurrentStudent } from '../studentAccounts'
import type { ClassEntry } from '../studentExample'
import { listStudentAttendances, type StudentAttendance } from './studentAttendancesApi'

const markOf = { presente: 'presente', tarde: 'retraso', ausente: 'ausencia' } as const
const savedStatus = { present: 'presente', late: 'tarde', absent: 'ausente' } as const

type HistoryRow = ClassEntry & { sessionId: string }
type RouterHistoryState =
  { kind: 'loading' } | { kind: 'ready'; attendances: StudentAttendance[] } | { kind: 'error' }

export function HistoryScreen(): React.JSX.Element {
  const routerStudentSession = useSessionStore((state) => state.routerStudentSession)
  const student = useCurrentStudent()
  if (routerStudentSession !== null) {
    return <RouterHistory key={routerStudentSession} session={routerStudentSession} />
  }
  if (student === null) {
    return <NoStudentSession />
  }
  const rows = student.history.map((entry) => ({ ...entry, sessionId: entry.date }))
  return (
    <HistoryLayout>
      <HistoryRows rows={rows} />
    </HistoryLayout>
  )
}

function RouterHistory({ session }: { session: number }): React.JSX.Element {
  const t = useText()
  const navigate = useNavigate()
  const request = useRef<AbortController | null>(null)
  const [history, setHistory] = useState<RouterHistoryState>({ kind: 'loading' })

  const load = useCallback(() => {
    if (useSessionStore.getState().routerStudentSession !== session) return
    request.current?.abort()
    const pending = new AbortController()
    request.current = pending
    void listStudentAttendances().then((result) => {
      const currentSession = useSessionStore.getState()
      // IPC termina en main. El renderer descarta una respuesta si dejó de esperarla.
      if (pending.signal.aborted || currentSession.routerStudentSession !== session) return
      if (result.kind === 'signed-out') {
        currentSession.clearSession()
        void navigate({ to: '/', replace: true })
        return
      }
      setHistory(result)
    })
  }, [navigate, session])

  const reload = useCallback(() => {
    setHistory({ kind: 'loading' })
    load()
  }, [load])

  useEffect(() => {
    load()
    window.addEventListener('focus', reload)
    return () => {
      window.removeEventListener('focus', reload)
      request.current?.abort()
    }
  }, [load, reload])

  let content: React.JSX.Element
  if (history.kind === 'loading') {
    content = <p role="status">{t('student.history.loading')}</p>
  } else if (history.kind === 'error') {
    content = (
      <div className="flex flex-col gap-3">
        <Alert as="p" tone="error" role="alert">
          {t('student.history.error')}
        </Alert>
        <Button tone="primary" className="w-fit" type="button" onClick={reload}>
          {t('student.history.retry')}
        </Button>
      </div>
    )
  } else {
    const rows = history.attendances.map(({ sessionId, date, checkedInAt, status }) => ({
      sessionId,
      date,
      arrival: checkedInAt === null ? null : clockTime(checkedInAt),
      status: savedStatus[status]
    }))
    content = <HistoryRows rows={rows} />
  }
  return <HistoryLayout>{content}</HistoryLayout>
}

function HistoryLayout({ children }: { children: React.ReactNode }): React.JSX.Element {
  const t = useText()
  return (
    <main className="flex min-h-screen items-center justify-center p-4 md:p-8">
      <section className="flex w-full max-w-md flex-col gap-6 rounded-box bg-base-100 p-4 md:p-8">
        <Link to="/student/dashboard" className={textLinkClassName({}, 'w-fit')}>
          {t('common.back')}
        </Link>
        <h1 className="text-3xl font-semibold text-base-content">{t('student.history.title')}</h1>
        {children}
      </section>
    </main>
  )
}

function HistoryRows({ rows }: { rows: HistoryRow[] }): React.JSX.Element {
  const t = useText()
  if (rows.length === 0) return <p>{t('student.history.empty')}</p>
  return (
    <ul className="list">
      {rows.map(({ sessionId, date, arrival, status }) => (
        <li key={sessionId} className="list-row items-center">
          <span>{classDayLabel(date)}</span>
          <span>{arrival === null ? '—' : formatTime(arrival)}</span>
          <span className="flex items-center gap-2">
            <span className={`${markClass(markOf[status])} shrink-0`} aria-hidden="true" />
            {t(statusLabelKey[status])}
          </span>
        </li>
      ))}
    </ul>
  )
}
