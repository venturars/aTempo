import { useEffect } from 'react'
import { Link, Navigate } from '@tanstack/react-router'
import { Alert, Button, buttonClassName, Spinner } from 'atempo-ui'
import { formatTime } from '../../lang/format'
import { useText } from '../../lang/useText'
import { RequireStudent } from '../../session/RequireStudent'
import { useSessionStore } from '../../session/sessionStore'
import { flowTopWithoutHeader } from '../flowLayout'
import {
  useStudentAttendanceHistory,
  useStudentAttendancesStore
} from '../history/studentAttendancesStore'
import { Tempito } from '../mascot/Tempito'
import { dateKey } from '../studentDate'
import { todayClass } from '../studentExample'
import { fireSideCannons } from './celebrate'

// Primero se comprueba la sesión: sin ella, se va al login sin lanzar el confeti.
export function RegisteredScreen(): React.JSX.Element {
  const sessionVersion = useSessionStore((state) => state.sessionVersion)
  return (
    <RequireStudent>
      <RegisteredView key={sessionVersion} />
    </RequireStudent>
  )
}

function RegisteredView(): React.JSX.Element | null {
  const t = useText()
  const demoStudent = useSessionStore((state) => state.demoStudent)
  const history = useStudentAttendanceHistory()
  const status = useStudentAttendancesStore((state) => state.status)
  const loadAttendances = useStudentAttendancesStore((state) => state.loadAttendances)
  const receipt = useStudentAttendancesStore((state) => state.checkInReceipt)
  const confirmation = useStudentAttendancesStore((state) => state.confirmation)
  const date = confirmation?.date ?? dateKey(new Date())
  const saved = history.find(
    (entry) =>
      entry.arrival !== null &&
      entry.date === date &&
      (confirmation === null || entry.sessionId === confirmation.sessionId)
  )
  const confirmedArrival =
    receipt !== null &&
    (demoStudent ? receipt.classId === todayClass.id : receipt.classId === null) &&
    receipt.date === date &&
    (confirmation === null || receipt.sessionId === confirmation.sessionId)
      ? receipt.arrival
      : null
  const arrival = confirmedArrival ?? saved?.arrival ?? null
  const hasArrival = arrival !== null
  const historyPending = status === 'idle' || status === 'loading'
  const historyNeedsRetry = confirmation !== null && status === 'error'

  useEffect(() => {
    if (status === 'idle') void loadAttendances()
  }, [loadAttendances, status])

  // Al llegar a esta pantalla con la entrada de hoy, confeti. Al salir, se para.
  useEffect(() => {
    if (hasArrival) return fireSideCannons()
  }, [hasArrival])

  if (arrival === null && confirmation === null && historyPending) return null
  // La consulta válida decide si se retiró la marca de una confirmación vinculada.
  if (arrival === null && (confirmation === null || status === 'ready')) {
    return <Navigate to="/student/dashboard" replace />
  }

  return (
    <main
      className={`page-enter flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center ${flowTopWithoutHeader}`}
    >
      {arrival !== null && (
        <>
          <Tempito mood="happy" className="mb-1 w-44 sm:w-48" />
          <h1 className="text-2xl font-semibold tracking-tight">{t('registered.title')}</h1>
          <p className="text-base text-base-content/60">
            {t('registered.arrivedAt')}{' '}
            <span className="font-medium tabular-nums text-base-content">
              {formatTime(arrival)}
            </span>
          </p>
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
