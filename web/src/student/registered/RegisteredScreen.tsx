import { useEffect } from 'react'
import { Link, Navigate } from '@tanstack/react-router'
import { Alert, Badge, Button, buttonClassName, Spinner } from 'atempo-ui'
import { formatTime } from '../../lang/format'
import { useText } from '../../lang/useText'
import { RequireStudent } from '../../session/RequireStudent'
import { useSessionStore } from '../../session/sessionStore'
import { statusBadgeProps, statusLabelKey } from '../attendanceStatus'
import { isScheduledSessionId } from '../classCode'
import { flowTopWithoutHeader } from '../flowLayout'
import {
  useStudentAttendanceHistory,
  useStudentAttendancesStore
} from '../history/studentAttendancesStore'
import { Tempito } from '../mascot/Tempito'
import { usesStudentDemoPreview } from '../studentAccounts'
import { dateFromKey, dateKey, formatDay } from '../studentDate'
import { fireSideCannons } from './celebrate'

// Primero se comprueba la sesión: sin ella, se va al login sin lanzar el confeti.
export function RegisteredScreen({ sessionId }: { sessionId?: string }): React.JSX.Element {
  const sessionVersion = useSessionStore((state) => state.sessionVersion)
  return (
    <RequireStudent>
      <RegisteredView key={JSON.stringify([sessionVersion, sessionId])} sessionId={sessionId} />
    </RequireStudent>
  )
}

function RegisteredView({ sessionId }: { sessionId?: string }): React.JSX.Element | null {
  const t = useText()
  const demoStudent = useSessionStore((state) => state.demoStudent)
  const history = useStudentAttendanceHistory()
  const status = useStudentAttendancesStore((state) => state.status)
  const loadAttendances = useStudentAttendancesStore((state) => state.loadAttendances)
  const receipt = useStudentAttendancesStore((state) => state.checkInReceipt)
  const legacySessionId = useStudentAttendancesStore((state) => state.legacyConfirmation?.sessionId)
  const targetId = sessionId ?? legacySessionId ?? null
  const matchingReceipt = receipt?.sessionId === targetId ? receipt : null
  const demo = demoStudent || usesStudentDemoPreview()
  const today = demo ? dateKey(new Date()) : null
  const saved = history.find((entry) => {
    if (entry.arrival === null) return false
    if (targetId !== null) return entry.sessionId === targetId
    return entry.date === today && !isScheduledSessionId(entry.sessionId)
  })
  const mark = matchingReceipt ?? saved
  const arrival = mark?.arrival ?? null
  const hasArrival = arrival !== null
  const historyPending = status === 'idle' || status === 'loading'
  const historyNeedsRetry = targetId !== null && status === 'error'

  useEffect(() => {
    if (status === 'idle') void loadAttendances()
  }, [loadAttendances, status])

  // Al llegar a esta pantalla con la entrada de hoy, confeti. Al salir, se para.
  useEffect(() => {
    if (hasArrival) return fireSideCannons()
  }, [hasArrival])

  if (!hasArrival && targetId === null && demo && historyPending) return null
  if (!hasArrival && (targetId === null || status === 'ready')) {
    return <Navigate to="/student/dashboard" replace />
  }

  return (
    <main
      className={`page-enter flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center ${flowTopWithoutHeader}`}
    >
      {arrival !== null && mark !== undefined && (
        <>
          <Tempito mood="happy" className="mb-1 w-44 sm:w-48" />
          <h1 className="text-2xl font-semibold tracking-tight">{t('registered.title')}</h1>
          <p className="text-base text-base-content/60">
            {t('registered.arrivedAt')}{' '}
            <span className="font-medium tabular-nums text-base-content">
              {formatTime(arrival)}
            </span>
          </p>
          {sessionId !== undefined ? (
            <div className="flex items-center gap-2">
              <Badge {...statusBadgeProps(mark.status)}>{t(statusLabelKey[mark.status])}</Badge>
              <span className="text-sm text-base-content/60">
                {formatDay(dateFromKey(mark.date))}
              </span>
            </div>
          ) : null}
        </>
      )}
      {!hasArrival && historyPending && (
        <p className="flex items-center gap-3" role="status">
          <Spinner className="motion-reduce:animate-none" />
          {t('history.loading')}
        </p>
      )}
      {historyNeedsRetry && (
        <>
          <Alert as="p" variant="soft" tone="error" className="w-full max-w-xs" role="alert">
            {t('history.loadError')}
          </Alert>
          <Button variant="ghost" type="button" onClick={() => void loadAttendances()}>
            {t('history.retry')}
          </Button>
        </>
      )}
      <Link
        className={buttonClassName({ tone: 'primary', size: 'lg' }, 'mt-5 w-full max-w-xs')}
        to="/student/dashboard"
      >
        {t('registered.backHome')}
      </Link>
    </main>
  )
}
