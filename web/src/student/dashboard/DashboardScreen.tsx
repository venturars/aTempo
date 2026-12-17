import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { buttonClassName } from 'atempo-ui'
import type { TextKey } from '../../lang/messages'
import { useText } from '../../lang/useText'
import { useSessionStore } from '../../session/sessionStore'
import {
  useStudentAttendanceHistory,
  useStudentAttendancesStore
} from '../history/studentAttendancesStore'
import { StudentLayout } from '../StudentLayout'
import { Tempito } from '../mascot/Tempito'
import { NoticesStatus } from '../notice/NoticesStatus'
import { useStudentNoticesStore } from '../notice/studentNoticesStore'
import { useCurrentStudent } from '../studentAccounts'
import { dateKey, greetingKeyForHour } from '../studentDate'
import { todayClass } from '../studentExample'
import { canRegister, homeStateFor, moodFor, subtitleFor } from './homeState'

const previewDays = ['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab']

// Solo en desarrollo, para enseñar los estados en la demo:
//   /student/dashboard?hora=08:50          → otra hora de hoy
//   /student/dashboard?hora=08:59:45       → con segundos
//   /student/dashboard?dia=sab&hora=10:00  → otro día de esta semana
function previewTime(): Date | null {
  if (!import.meta.env.DEV) return null
  const params = new URLSearchParams(window.location.search)
  const hourParam = params.get('hora')
  const dayParam = params.get('dia')
  if (hourParam === null && dayParam === null) return null

  const preview = new Date()
  const time = hourParam === null ? null : /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(hourParam)
  if (time !== null) preview.setHours(Number(time[1]), Number(time[2]), Number(time[3] ?? 0), 0)
  const weekday = dayParam === null ? -1 : previewDays.indexOf(dayParam)
  if (weekday !== -1) preview.setDate(preview.getDate() + (weekday - preview.getDay()))
  return preview
}

// La hora actual, puesta al día cada segundo: Tempito se agobia solo en los últimos 30 segundos.
// Con ?hora= la hora de la vista previa avanza también, para ver el cambio de ánimo.
function useNow(): Date {
  const [now, setNow] = useState(() => previewTime() ?? new Date())
  useEffect(() => {
    const isPreview = previewTime() !== null
    const timer = window.setInterval(() => {
      setNow((current) => (isPreview ? new Date(current.getTime() + 1000) : new Date()))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

export function DashboardScreen(): React.JSX.Element {
  return (
    <StudentLayout place="center">
      <DashboardContent />
    </StudentLayout>
  )
}

function DashboardContent(): React.JSX.Element {
  const t = useText()
  const now = useNow()
  const student = useCurrentStudent()
  const demoStudent = useSessionStore((state) => state.demoStudent)
  const history = useStudentAttendanceHistory()
  const receipt = useStudentAttendancesStore((state) => state.checkInReceipt)
  const confirmedSession = useStudentAttendancesStore((state) => state.confirmedClassSession)
  const status = useStudentAttendancesStore((state) => state.status)
  const loadAttendances = useStudentAttendancesStore((state) => state.loadAttendances)
  useEffect(() => {
    if (demoStudent && status === 'idle') void loadAttendances()
  }, [demoStudent, loadAttendances, status])
  const firstName = student.name.trim().split(/\s+/)[0] ?? ''
  const notices = useStudentNoticesStore((state) => state.notices)
  const noticesStatus = useStudentNoticesStore((state) => state.status)
  const loadNotices = useStudentNoticesStore((state) => state.loadNotices)
  useEffect(() => {
    if (demoStudent && noticesStatus === 'idle') void loadNotices()
  }, [demoStudent, loadNotices, noticesStatus])
  const today = dateKey(now)
  const confirmedArrival =
    receipt?.classId === todayClass.id && receipt.date === today ? receipt.arrival : null
  const confirmedSessionId =
    confirmedSession?.classId === todayClass.id && confirmedSession.date === today
      ? confirmedSession.sessionId
      : null
  const state = demoStudent
    ? homeStateFor(now, history, notices, confirmedArrival, confirmedSessionId)
    : { kind: 'schedule-unavailable' as const }

  return (
    <div className="flex w-full max-w-lg flex-col items-center gap-8 text-center">
      <Tempito mood={moodFor(state, now)} className="-mb-4 w-40 sm:w-48" />
      <div className="flex flex-col gap-3">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          {state.kind === 'registered' ? (
            t(inClassPhraseKey(`${student.email} ${now.toDateString()}`), {
              name: firstName
            })
          ) : (
            <>
              {t(greetingKeyForHour(now.getHours()))},{' '}
              <span className="whitespace-nowrap">{firstName}</span>
            </>
          )}
        </h1>
        <p className="text-lg tabular-nums text-base-content/60 sm:text-xl">{subtitleFor(state)}</p>
      </div>
      {/* Solo en este estado un aviso puede cambiar lo que se ve. */}
      {state.kind === 'upcoming' ? <NoticesStatus /> : null}
      {!demoStudent || canRegister(state) ? (
        <Link
          id="registrar-asistencia"
          className={buttonClassName({ tone: 'primary', size: 'lg' }, 'w-full max-w-xs')}
          to="/student/scan"
        >
          {t('dashboard.register')}
        </Link>
      ) : null}
    </div>
  )
}

const inClassPhrases: TextKey[] = [
  'dashboard.inClass.enjoy',
  'dashboard.inClass.inside',
  'dashboard.inClass.makeTheMost',
  'dashboard.inClass.goForIt'
]

// Ya está en clase: cada alumno ve una frase de ánimo, y cambia de un día a otro.
// La frase sale de la semilla (correo y día), así no cambia al volver a la pantalla.
function inClassPhraseKey(seed: string): TextKey {
  const total = [...seed].reduce((sum, letter) => sum + letter.charCodeAt(0), 0)
  return inClassPhrases[total % inClassPhrases.length] ?? inClassPhrases[0]
}
