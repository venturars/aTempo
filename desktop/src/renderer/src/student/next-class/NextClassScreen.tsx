import { Link, useNavigate } from '@tanstack/react-router'
import { Alert, Button, textLinkClassName } from 'atempo-ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { formatDate, formatTime } from '../../lang/format'
import { useText } from '../../lang/useText'
import { useSessionStore } from '../../session/sessionStore'
import { NoStudentSession } from '../NoStudentSession'
import { useCurrentStudent } from '../studentAccounts'
import { getNextScheduledSession, type StudentScheduledSession } from './studentScheduledSessionApi'

type NextClassState =
  | { kind: 'loading' }
  | { kind: 'ready'; session: StudentScheduledSession | null }
  | { kind: 'error' }

export function NextClassScreen(): React.JSX.Element {
  const t = useText()
  const routerStudentSession = useSessionStore((state) => state.routerStudentSession)
  const student = useCurrentStudent()
  if (routerStudentSession === null && student === null) return <NoStudentSession />

  return (
    <main className="flex min-h-screen items-center justify-center p-4 md:p-8">
      <section className="flex w-full max-w-md flex-col gap-6 rounded-box bg-base-100 p-4 md:p-8">
        <Link to="/student/dashboard" className={textLinkClassName({}, 'w-fit')}>
          {t('common.back')}
        </Link>
        <h1 className="text-3xl font-semibold text-base-content">
          {t('student.dashboard.actions.nextClass')}
        </h1>
        {routerStudentSession === null ? (
          <p>{t('student.nextClass.empty')}</p>
        ) : (
          <RouterNextClass key={routerStudentSession} session={routerStudentSession} />
        )}
      </section>
    </main>
  )
}

function RouterNextClass({ session }: { session: number }): React.JSX.Element {
  const t = useText()
  const navigate = useNavigate()
  const request = useRef<AbortController | null>(null)
  const [nextClass, setNextClass] = useState<NextClassState>({ kind: 'loading' })

  const load = useCallback(() => {
    if (useSessionStore.getState().routerStudentSession !== session) return
    request.current?.abort()
    const pending = new AbortController()
    request.current = pending
    void getNextScheduledSession().then((result) => {
      const currentSession = useSessionStore.getState()
      if (pending.signal.aborted || currentSession.routerStudentSession !== session) return
      if (result.kind === 'signed-out') {
        currentSession.clearSession()
        void navigate({ to: '/', replace: true })
        return
      }
      setNextClass(result)
    })
  }, [navigate, session])

  useEffect(() => {
    load()
    return () => request.current?.abort()
  }, [load])

  function retry(): void {
    setNextClass({ kind: 'loading' })
    load()
  }

  if (nextClass.kind === 'loading') return <p role="status">{t('student.nextClass.loading')}</p>
  if (nextClass.kind === 'error') {
    return (
      <div className="flex flex-col gap-3">
        <Alert as="p" tone="error" role="alert">
          {t('student.nextClass.error')}
        </Alert>
        <Button tone="primary" className="w-fit" type="button" onClick={retry}>
          {t('student.nextClass.retry')}
        </Button>
      </div>
    )
  }
  if (nextClass.session === null) return <p>{t('student.nextClass.empty')}</p>

  const { courseName, date, startsAt } = nextClass.session
  const calendarDay = new Date(`${date}T00:00:00Z`)
  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-xl font-medium">{courseName}</h2>
      <p className="flex flex-wrap gap-x-3 gap-y-1">
        <time dateTime={date}>
          {formatDate(calendarDay, { dateStyle: 'long', timeZone: 'UTC' })}
        </time>
        <time dateTime={startsAt}>{formatTime(startsAt)}</time>
      </p>
    </div>
  )
}
