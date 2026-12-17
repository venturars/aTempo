import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Alert, Badge, Button, buttonClassName, Spinner } from 'atempo-ui'
import type { TextKey } from '../../lang/messages'
import { formatTime } from '../../lang/format'
import { useText } from '../../lang/useText'
import { useSessionStore } from '../../session/sessionStore'
import {
  useStudentAttendanceHistory,
  useStudentAttendancesStore
} from '../history/studentAttendancesStore'
import { statusBadgeProps, statusLabelKey } from '../attendanceStatus'
import { StudentLayout } from '../StudentLayout'
import { Tempito } from '../mascot/Tempito'
import { NoticesStatus } from '../notice/NoticesStatus'
import { useStudentNoticesStore } from '../notice/studentNoticesStore'
import { useCurrentStudent, usesStudentDemoPreview } from '../studentAccounts'
import { todayClass } from '../studentExample'
import { dateFromKey, dateKey, formatDay, greetingKeyForHour } from '../studentDate'
import { canRegister, homeStateFor, moodFor, subtitleFor } from './homeState'
import { type ScheduledClass, useStudentSchedule } from './studentSchedule'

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
  const sessionVersion = useSessionStore((state) => state.sessionVersion)
  return (
    <StudentLayout place="center">
      {usesStudentDemoPreview() ? (
        <DemoDashboardContent />
      ) : (
        <ConnectedDashboard key={sessionVersion} />
      )}
    </StudentLayout>
  )
}

function DemoDashboardContent(): React.JSX.Element {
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

function ConnectedDashboard(): React.JSX.Element {
  const t = useText()
  const { schedule, retry } = useStudentSchedule()
  const student = useCurrentStudent()
  const firstName = student.name.trim().split(/\s+/)[0] ?? ''
  const history = useStudentAttendanceHistory()
  const receipt = useStudentAttendancesStore((state) => state.checkInReceipt)
  const status = useStudentAttendancesStore((state) => state.status)
  const loadAttendances = useStudentAttendancesStore((state) => state.loadAttendances)

  useEffect(() => {
    if (status === 'idle') void loadAttendances()
  }, [loadAttendances, status])

  function classLabel(session: ScheduledClass): string {
    return `${formatDay(dateFromKey(session.date))} · ${formatTime(session.starts_at)}`
  }

  return (
    <div className="flex w-full max-w-lg flex-col items-center gap-6 text-center">
      <Tempito mood="chill" className="-mb-4 w-40 sm:w-48" />
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
        {t(greetingKeyForHour(new Date().getHours()))}, {firstName}
      </h1>
      {schedule.kind === 'loading' ? (
        <p className="flex items-center gap-2" role="status">
          <Spinner className="motion-reduce:animate-none" />
          {t('dashboard.schedule.loading')}
        </p>
      ) : schedule.kind === 'error' ? (
        <div className="flex w-full flex-col items-center gap-3">
          <Alert tone="error" variant="soft" role="alert">
            {t('dashboard.schedule.error')}
          </Alert>
          <Button type="button" variant="ghost" onClick={retry}>
            {t('history.retry')}
          </Button>
        </div>
      ) : (
        <>
          {schedule.session === null ? (
            <p className="text-base-content/60">{t('dashboard.schedule.empty')}</p>
          ) : (
            <section className="panel-card w-full rounded-box p-5 text-left">
              <h2 className="text-sm font-medium">{t('dashboard.schedule.next')}</h2>
              <p className="mt-1 text-lg font-semibold">{schedule.session.course_name}</p>
              <p className="text-base-content/60">{classLabel(schedule.session)}</p>
            </section>
          )}
          {schedule.openSessions.length === 0 ? null : (
            <>
              <section className="panel-card w-full rounded-box p-5 text-left">
                <h2 className="font-medium">{t('dashboard.schedule.open')}</h2>
                <ul className="mt-2 flex flex-col gap-3">
                  {schedule.openSessions.map((session) => {
                    const saved = history.find(({ sessionId }) => sessionId === session.session_id)
                    const mark = receipt?.sessionId === session.session_id ? receipt : saved
                    return (
                      <li key={session.session_id} className="flex flex-wrap justify-between gap-2">
                        <div>
                          <p className="font-medium">{session.course_name}</p>
                          <p className="text-sm text-base-content/60">{classLabel(session)}</p>
                        </div>
                        {mark?.arrival ? (
                          <Badge {...statusBadgeProps(mark.status)}>
                            {t(statusLabelKey[mark.status])}
                          </Badge>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              </section>
              <Link
                id="registrar-asistencia"
                className={buttonClassName({ tone: 'primary', size: 'lg' }, 'w-full max-w-xs')}
                to="/student/scan"
              >
                {t('dashboard.register')}
              </Link>
            </>
          )}
        </>
      )}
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
