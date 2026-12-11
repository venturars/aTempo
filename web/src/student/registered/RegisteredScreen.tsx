import { useEffect, useState } from 'react'
import { Link, Navigate } from '@tanstack/react-router'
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
  const history = useStudentAttendanceHistory()
  const status = useStudentAttendancesStore((state) => state.status)
  const loadAttendances = useStudentAttendancesStore((state) => state.loadAttendances)
  const [confirmedArrival] = useState(
    () => useStudentAttendancesStore.getState().confirmationArrival
  )
  const todayDate = dateKey(new Date())
  const today = history.find((entry) => entry.date === todayDate && entry.arrival !== null)
  const arrival = confirmedArrival ?? today?.arrival ?? null

  useEffect(() => {
    if (confirmedArrival !== null) {
      useStudentAttendancesStore.getState().setConfirmationArrival(null)
    }
  }, [confirmedArrival])

  useEffect(() => {
    if (status === 'idle') void loadAttendances()
  }, [loadAttendances, status])

  // Al llegar a esta pantalla con la entrada de hoy, confeti. Al salir, se para.
  useEffect(() => {
    if (arrival !== null) return fireSideCannons()
  }, [arrival])

  // Sin entrada de hoy no hay nada que celebrar: vuelve al inicio.
  if (arrival === null && (status === 'idle' || status === 'loading')) return null
  if (arrival === null) return <Navigate to="/student/dashboard" replace />

  return (
    <main
      className={`page-enter flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center ${flowTopWithoutHeader}`}
    >
      <Tempito mood="happy" className="mb-1 w-44 sm:w-48" />
      <h1 className="text-2xl font-semibold tracking-tight">{t('registered.title')}</h1>
      <p className="text-base text-base-content/60">
        {t('registered.arrivedAt')}{' '}
        <span className="font-medium tabular-nums text-base-content">{formatTime(arrival)}</span>
      </p>
      <Link className="btn btn-primary btn-lg mt-5 w-full max-w-xs" to="/student/dashboard">
        {t('registered.backHome')}
      </Link>
    </main>
  )
}
