import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Alert, Badge, Button, Spinner } from 'atempo-ui'
import { checkedInByStudent } from '../api/attendanceRules'
import { getDemoControls } from '../api/client'
import { clockTime, dayOf } from '../api/isoTime'
import { explicitlyUsesMockTransport, usesHttpTransport } from '../api/transportMode'
import { formatCivilDate, formatTime } from '../lang/format'
import type { TextKey } from '../lang/messages'
import { text, useText } from '../lang/useText'
import { useLoginStore } from '../login/loginStore'
import { teacherDemoAccount } from '../login/teacherDemoAccount'
import { BackButton } from '../navigation/BackButton'
import { useSessionStore } from '../session/sessionStore'
import { isEditablePhase } from './apiValues'
import {
  todayArrival,
  todayMark,
  todayPhase,
  usePanelStore,
  type MarkChange,
  type PanelTab,
  type TodayStudent
} from './panelStore'
import { AccountMenu } from './AccountMenu'
import { ChangePasswordDialog } from './ChangePasswordDialog'
import { Avatar } from './avatar'
import { AttendanceRefreshNotice, CorrectionReasonDialog } from './CorrectionReasonDialog'
import { JustificationAccess } from './JustificationAccess'
import { MarkControl } from './markControl'
import { CorrectionDialog, type CorrectionDraft } from './markCorrection'
import { CourseNotices } from './CourseNotices'
import { demoNoticesCourseId } from './courseNoticesApi'
import { SettingsView } from './SettingsView'
import { SessionQr } from './sessionQr'
import { PlannedSessionPicker, SessionsListView } from './SessionsListView'
import { StatsView } from './StatsView'
import { ConnectedStatsView } from './ConnectedStatsView'
import { StudentHistory } from './StudentHistory'
import { StatWell } from './StatWell'
import { ConnectedStudentFile } from './ConnectedStudentFile'
import { useCourseStatsStore } from './courseStatsStore'
import { StudentJustifications } from './StudentJustifications'
import { RiskHint } from './riskHint'
import {
  compareByName,
  course,
  dashboardDate,
  dashboardHeading,
  rowsWithMarks,
  sessionCounts,
  sessionsListDemo,
  sessionTitle,
  studentHistory,
  studentJustifications,
  studentSummary,
  timeRangeLabel,
  type Attendance,
  type ClassSession,
  type Phase,
  type RosterRow
} from './roster'

const tabs: { id: PanelTab; label: TextKey }[] = [
  { id: 0, label: 'panel.nav.dashboard' },
  { id: 1, label: 'panel.nav.sessions' },
  { id: 2, label: 'panel.nav.stats' },
  { id: 3, label: 'panel.nav.settings' }
]
const sections = tabs.filter((item) => item.id !== 3)

// Nombre de la barra lateral. Si se abre la ruta del panel sin entrar, el de la cuenta de ejemplo.
function useTeacherName(): string {
  return (
    useSessionStore((state) => state.name) ?? (usesHttpTransport() ? '' : teacherDemoAccount.name)
  )
}

// Quién firma una corrección: solo un profesor con la sesión abierta. Sin sesión no se guarda.
function useSigner(): string | null {
  return useSessionStore((state) => (state.profile === 'teacher' ? state.name : null))
}

const noSignerText: TextKey = 'panel.correction.noSigner'
const notSavedText: TextKey = 'panel.correction.notSaved'

function shownTime(time: string): string {
  return time === '—' ? time : formatTime(time)
}

export function PanelScreen({ demoMode = true }: { demoMode?: boolean }): React.JSX.Element {
  const t = useText()
  const connected = usesHttpTransport()
  const tab = usePanelStore((state) => state.tab)
  const classId = usePanelStore((state) => state.classId)
  const studentName = usePanelStore((state) => (connected ? null : state.studentName))
  const statsStudentId = usePanelStore((state) => (connected ? state.statsStudentId : null))
  const courseStats = useCourseStatsStore((state) => state.stats)
  const statsStudent = courseStats?.students.find(({ id }) => id === statsStudentId) ?? null
  // Nombre de la ficha abierta: el de la demo o el del curso del servidor.
  const fileName = studentName ?? statsStudent?.name ?? null
  const todayLoad = usePanelStore((state) => state.todayLoad)
  const courseId = usePanelStore((state) => state.session?.courseId ?? null)
  const noticesCourseId = demoMode ? demoNoticesCourseId : todayLoad === 'ready' ? courseId : null
  const sessionVersion = useSessionStore((state) => state.sessionVersion)
  const setTab = usePanelStore((state) => state.setTab)
  const goBack = usePanelStore((state) => state.goBack)
  const selected = connected
    ? null
    : (sessionsListDemo.find((session) => session.id === classId) ?? null)
  const title = connected && tab === 0 ? t('roster.today') : pageTitle(tab, selected)
  const back = backLabel(tab, selected, fileName)
  const teacherName = useTeacherName()
  const signedIn = useSessionStore((state) => state.profile === 'teacher')
  const canOpenAdministration = useSessionStore(
    (state) => state.profile === 'teacher' && state.canOpenAdministration
  )
  // Con Auth0 la contraseña vive en Auth0: la de la demo no sirve para entrar.
  const [authConfigured, setAuthConfigured] = useState(() => !explicitlyUsesMockTransport())
  useEffect(() => {
    if (explicitlyUsesMockTransport()) return
    void window.api.auth.isConfigured().then(setAuthConfigured, () => setAuthConfigured(true))
  }, [])
  const [changingPassword, setChangingPassword] = useState(false)
  const [passwordChanged, setPasswordChanged] = useState(false)
  const navigate = useNavigate()
  // El reinicio de Hoy puede llegar a la vista antes de que el router la desmonte.
  const leavingPanelRef = useRef(false)

  const leaveSignedOutPanel = useCallback(() => {
    if (leavingPanelRef.current) return
    leavingPanelRef.current = true
    usePanelStore.getState().resetToday()
    useSessionStore.getState().clearSession()
    useLoginStore.getState().showSessionExpired()
    setTab(0)
    void navigate({ to: '/' })
  }, [navigate, setTab])

  useEffect(() => {
    if (todayLoad === 'signedOut') leaveSignedOutPanel()
  }, [todayLoad, leaveSignedOutPanel])

  function logOut(): void {
    leavingPanelRef.current = true
    usePanelStore.getState().resetToday()
    useSessionStore.getState().endSession()
    setTab(0)
    void navigate({ to: '/', replace: true })
  }

  function openAdministration(): void {
    setTab(0)
    void navigate({ to: '/admin' })
  }

  return (
    <div className="teacher-panel grid min-h-screen grid-cols-1 bg-base-200 md:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className="flex flex-col border-base-content/4 bg-base-100 md:sticky md:top-0 md:h-screen md:border-r">
        <button
          type="button"
          className="cursor-pointer border-0 bg-transparent px-5 pt-8 pb-4 text-left text-xl font-semibold"
          onClick={() => setTab(0)}
        >
          aTempo
        </button>
        <nav aria-label={t('panel.nav.sections')}>
          <ul className="menu w-full px-2">
            {sections
              .filter((item) => !connected || item.id !== 1)
              .map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={
                      tab === item.id
                        ? 'cursor-pointer bg-primary/10 font-medium text-primary'
                        : 'cursor-pointer font-normal text-base-content/70'
                    }
                    aria-current={tab === item.id ? 'page' : undefined}
                    onClick={() => setTab(item.id)}
                  >
                    {t(item.label)}
                  </button>
                </li>
              ))}
          </ul>
        </nav>
        <AccountMenu
          name={teacherName}
          onOpenSettings={demoMode ? () => setTab(3) : undefined}
          onOpenAdministration={canOpenAdministration ? openAdministration : undefined}
          onChangePassword={
            signedIn && !authConfigured
              ? () => {
                  setPasswordChanged(false)
                  setChangingPassword(true)
                }
              : undefined
          }
          onLogOut={logOut}
        />
      </aside>
      <main
        className={`mx-auto flex w-full min-w-0 justify-self-center flex-col gap-5 px-8 py-8 ${
          tab === 2 && fileName === null ? 'max-w-6xl' : 'max-w-4xl'
        }`}
      >
        <header className="flex flex-col gap-3">
          {back !== null ? <BackButton to={back} onClick={goBack} /> : null}
          {fileName !== null ? (
            <div className="flex items-center gap-3">
              <Avatar name={fileName} tall />
              <div>
                <h1 className="text-xl font-medium">{fileName}</h1>
                <p className="text-sm text-base-content/60">
                  {statsStudent === null ? course.name : courseStats?.courseName}
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-start justify-between gap-3">
              <div className={tab === 0 ? 'flex min-w-0 items-baseline gap-3' : 'min-w-0'}>
                <h1 className="text-xl font-medium">{title}</h1>
                {tab === 0 && !connected ? (
                  <p className="text-sm text-base-content/60">{dashboardDate()}</p>
                ) : null}
              </div>
              {tab === 1 && selected !== null ? <JustificationAccess /> : null}
            </div>
          )}
        </header>
        {passwordChanged ? (
          <p className="text-sm text-success" role="status">
            {t('panel.password.changed')}
          </p>
        ) : null}
        {connected && (tab === 0 || tab === 1) ? (
          <>
            <TodayView leavingPanelRef={leavingPanelRef} connected />
            {tab === 0 && noticesCourseId !== null ? (
              <CourseNotices
                key={`${sessionVersion}:${demoMode}:${noticesCourseId}`}
                courseId={noticesCourseId}
                demoMode={demoMode}
                onSignedOut={leaveSignedOutPanel}
              />
            ) : null}
          </>
        ) : studentName !== null ? (
          <StudentFile name={studentName} />
        ) : tab === 0 ? (
          <TodayView leavingPanelRef={leavingPanelRef} />
        ) : tab === 1 ? (
          <ClassesView selected={selected} />
        ) : tab === 2 ? (
          connected ? (
            courseStats !== null && statsStudent !== null ? (
              <ConnectedStudentFile
                key={statsStudent.id}
                stats={courseStats}
                studentId={statsStudent.id}
                onSignedOut={leaveSignedOutPanel}
              />
            ) : (
              <ConnectedStatsView onSignedOut={leaveSignedOutPanel} />
            )
          ) : (
            <StatsView />
          )
        ) : (
          <SettingsView />
        )}
      </main>
      {changingPassword && signedIn ? (
        <ChangePasswordDialog
          onClose={() => setChangingPassword(false)}
          onSaved={() => setPasswordChanged(true)}
        />
      ) : null}
      <CloseDialog />
      <CorrectionReasonDialog />
    </div>
  )
}

function pageTitle(tab: PanelTab, selected: ClassSession | null): string {
  if (tab === 1 && selected !== null) {
    return sessionTitle(selected.id)
  }
  if (tab === 0) {
    return dashboardHeading()
  }
  return text(tabs[tab]?.label ?? 'panel.nav.dashboard')
}

// La pantalla a la que vuelve el botón de arriba. Las secciones de la barra lateral no tienen.
function backLabel(
  tab: PanelTab,
  selected: ClassSession | null,
  studentName: string | null
): string | null {
  if (studentName !== null) {
    if (tab === 1 && selected !== null) {
      return sessionTitle(selected.id)
    }
    return pageTitle(tab, null)
  }
  if (tab === 1 && selected !== null) {
    return text('panel.nav.sessions')
  }
  return null
}

function TodayView({
  leavingPanelRef,
  connected = false
}: {
  leavingPanelRef: React.RefObject<boolean>
  connected?: boolean
}): React.JSX.Element {
  const t = useText()
  const todayLoad = usePanelStore((state) => state.todayLoad)
  const todayResets = usePanelStore((state) => state.todayResets)
  const todayError = usePanelStore((state) => state.todayError)
  const correctionOpen = usePanelStore((state) => state.pendingCorrection !== null)
  const loadToday = usePanelStore((state) => state.loadToday)

  useEffect(() => {
    if (todayLoad === 'loading' && !leavingPanelRef.current) {
      void loadToday()
    }
  }, [leavingPanelRef, todayLoad, todayResets, loadToday])

  const alert =
    todayError === null ? null : (
      <Alert role="alert" tone="error" variant="soft">
        <span>{t(todayError)}</span>
      </Alert>
    )

  const picker = connected ? <PlannedSessionPicker /> : null

  if (todayLoad === 'loading' || todayLoad === 'signedOut') {
    return (
      <>
        {picker}
        <section className="card bg-base-100 shadow-sm">
          <div className="card-body items-center">
            <Spinner label={t(connected ? 'panel.sessions.loading' : 'panel.today.loading')} />
          </div>
        </section>
      </>
    )
  }
  if (todayLoad === 'denied') {
    return (
      <>
        {picker}
        {alert}
      </>
    )
  }
  if (todayLoad === 'failed') {
    return (
      <>
        {picker}
        {alert}
        <Button type="button" className="w-fit" onClick={() => void loadToday()}>
          {t('panel.today.retry')}
        </Button>
      </>
    )
  }
  if (todayLoad === 'empty') {
    return (
      <section className="card bg-base-100 shadow-sm">
        <div className="card-body">
          <p className="text-sm text-base-content/60">
            {t(connected ? 'panel.sessions.noClasses' : 'panel.today.noClasses')}
          </p>
        </div>
      </section>
    )
  }
  return (
    <>
      {picker}
      {alert}
      {correctionOpen ? null : <AttendanceRefreshNotice />}
      <TodayClass connected={connected} />
    </>
  )
}

const attendanceRefreshMilliseconds = 5000

function TodayClass({ connected }: { connected: boolean }): React.JSX.Element {
  const t = useText()
  const session = usePanelStore((state) => state.session)
  const students = usePanelStore((state) => state.students)
  const records = usePanelStore((state) => state.records)
  const checkInCode = usePanelStore((state) => state.checkInCode)
  const busy = usePanelStore((state) => state.busy)
  const canSimulateArrival = usePanelStore((state) => state.canSimulateArrival)
  const simulateArrival = usePanelStore((state) => state.simulateArrival)
  const openSession = usePanelStore((state) => state.openSession)
  const askClose = usePanelStore((state) => state.askClose)
  const reopenSession = usePanelStore((state) => state.reopenSession)
  const canReopen = !connected && getDemoControls() !== null
  const refreshCheckInCode = usePanelStore((state) => state.refreshCheckInCode)
  const refreshAttendances = usePanelStore((state) => state.refreshAttendances)
  const sessionRefreshPending = usePanelStore(
    (state) => state.attendanceRefreshPending === 'session'
  )
  const listOpen = session?.state === 'open'
  const shouldRefreshAttendances = listOpen || sessionRefreshPending

  // La misma cadencia permite recuperar una sesión pendiente aunque no esté abierta.
  useEffect(() => {
    if (!shouldRefreshAttendances) return
    const interval = window.setInterval(
      () => void refreshAttendances(),
      attendanceRefreshMilliseconds
    )
    return () => window.clearInterval(interval)
  }, [shouldRefreshAttendances, refreshAttendances])
  const openStudent = usePanelStore((state) => state.openStudent)
  const requestMark = usePanelStore((state) => state.requestMark)
  const requestTime = usePanelStore((state) => state.requestTime)
  const changes = usePanelStore((state) => state.changes)
  const phase = todayPhase({ session })
  const roster = students
    .map((student) => ({
      ...student,
      mark: todayMark({ session, records }, student.studentId),
      time: todayArrival({ records, session }, student.studentId),
      checkedIn:
        records[student.studentId] !== undefined && checkedInByStudent(records[student.studentId])
    }))
    .sort((a, b) => compareByName(a.name, b.name))
  const present = roster.filter((row) => row.mark === 'presente').length
  const late = roster.filter((row) => row.mark === 'retraso').length
  const absent = roster.filter((row) => row.mark === 'ausente').length
  const courseName = session?.courseName ?? ''
  const sessionDate = session === null ? '' : formatCivilDate(dayOf(session.startsAt))
  const courseTime =
    session === null
      ? ''
      : `${formatTime(clockTime(session.startsAt))}–${formatTime(clockTime(session.endsAt))}`

  return (
    <section className="card overflow-hidden bg-base-100 shadow-sm">
      <div className="card-body gap-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-medium">{courseName}</h2>
            <p className="text-sm text-base-content/60">{courseTime}</p>
            {connected && session !== null ? (
              <p className="text-sm text-base-content/60">
                {sessionDate} · {session.room}
              </p>
            ) : null}
          </div>
          {phase === 'programada' ? (
            <Button type="button" tone="primary" disabled={busy} onClick={() => void openSession()}>
              {t('panel.today.openList')}
            </Button>
          ) : null}
          {phase === 'abierta' ? (
            <div className="flex flex-wrap gap-2">
              {connected ? null : (
                <Button
                  type="button"
                  disabled={busy || !canSimulateArrival}
                  onClick={() => void simulateArrival()}
                >
                  {t('panel.today.simulateArrival')}
                </Button>
              )}
              <Button type="button" tone="primary" disabled={busy} onClick={askClose}>
                {t('panel.today.closeList')}
              </Button>
            </div>
          ) : null}
          {phase === 'cancelada' ? (
            <Badge variant="ghost">{t('panel.today.cancelled')}</Badge>
          ) : null}
          {phase === 'cerrada' && !connected ? (
            <Button
              type="button"
              disabled={busy || !canReopen}
              onClick={() => void reopenSession()}
            >
              {t('panel.today.reopen')}
            </Button>
          ) : null}
        </div>
        {phase === 'abierta' ? (
          <div className="flex justify-center py-2">
            <SessionQr
              key={session?.id}
              sessionId={connected ? session?.id : undefined}
              code={checkInCode?.code ?? null}
              expiresAt={checkInCode?.expiresAt ?? null}
              onExpire={refreshCheckInCode}
            />
          </div>
        ) : null}
        {phase === 'cerrada' ? (
          <div className="grid grid-cols-3 gap-3">
            <StatWell value={String(present)} label={t('panel.counts.present')} />
            <StatWell value={String(late)} label={t('panel.counts.late')} />
            <StatWell value={String(absent)} label={t('panel.counts.absent')} />
          </div>
        ) : null}
      </div>
      {connected && roster.length === 0 ? (
        <p className="border-t border-base-content/4 px-5 py-4 text-sm">
          {t('panel.sessions.noStudents')}
        </p>
      ) : (
        <RosterTable
          roster={roster}
          phase={phase}
          openStudent={connected ? undefined : openStudent}
          when={connected ? sessionDate : dashboardDate()}
          requestMark={requestMark}
          requestTime={requestTime}
          changes={changes.filter((change) => change.sessionId === session?.id)}
          embedded
        />
      )}
    </section>
  )
}

function RosterTable({
  roster,
  phase,
  openStudent,
  when,
  requestMark,
  requestTime,
  changes,
  compact = false,
  embedded = false
}: {
  roster: (TodayStudent & { mark: Attendance | 'none'; time: string; checkedIn: boolean })[]
  phase: Phase
  openStudent?: (name: string) => void
  when: string
  requestMark: (studentId: string, mark: Attendance) => void
  requestTime: (studentId: string, time: string) => void
  changes: MarkChange[]
  compact?: boolean
  embedded?: boolean
}): React.JSX.Element {
  const t = useText()
  const editable = isEditablePhase(phase)
  const started = editable
  return (
    <div
      className={
        embedded
          ? 'overflow-x-auto border-t border-base-content/4'
          : 'overflow-x-auto rounded-box bg-base-100 shadow-sm'
      }
    >
      <table
        className={
          compact
            ? 'table table-live'
            : started
              ? 'table table-roster table-spread min-w-[48rem]'
              : 'table table-roster'
        }
      >
        {started ? (
          <thead>
            <tr>
              <th>{t('panel.table.student')}</th>
              <th>{t('panel.table.arrival')}</th>
              <th>{t('panel.table.status')}</th>
            </tr>
          </thead>
        ) : null}
        <tbody>
          {roster.map(({ studentId, name, mark: status, time, checkedIn }) => (
            <tr key={studentId}>
              <td>
                <div className="flex w-full items-center gap-3">
                  {openStudent === undefined ? (
                    <>
                      <Avatar name={name} compact={compact} />
                      <span className="whitespace-nowrap">{name}</span>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        aria-label={name}
                        className="flex cursor-pointer items-center gap-3 border-0 bg-transparent p-0 text-left font-medium text-inherit"
                        onClick={() => openStudent(name)}
                      >
                        <Avatar name={name} compact={compact} />
                        <span className="whitespace-nowrap">{name}</span>
                      </button>
                      {status === 'none' || status === 'pendiente' ? (
                        <RiskHint name={name} />
                      ) : null}
                    </>
                  )}
                </div>
              </td>
              {started ? (
                <td>
                  <TimeField
                    time={time}
                    enabled={editable && (status === 'presente' || status === 'retraso')}
                    onCommit={(value) => requestTime(studentId, value)}
                  />
                </td>
              ) : null}
              {started ? (
                <td>
                  <MarkControl
                    status={status}
                    arrivalAccepted={checkedIn}
                    person={name}
                    when={when}
                    changes={changes.filter((change) => change.student === name)}
                    onPick={(mark) => requestMark(studentId, mark)}
                  />
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ClassesView({ selected }: { selected: ClassSession | null }): React.JSX.Element {
  const openStudent = usePanelStore((state) => state.openStudent)
  const sessionMarks = usePanelStore((state) => state.sessionMarks)
  const correctSessionMark = usePanelStore((state) => state.correctSessionMark)
  const changes = usePanelStore((state) => state.changes)
  const signer = useSigner()
  const [draft, setDraft] = useState<CorrectionDraft | null>(null)
  const t = useText()

  if (selected === null) {
    return <SessionsListView />
  }

  const rows = rowsWithMarks(selected.rows, sessionMarks[selected.id]).sort((a, b) =>
    compareByName(a.name, b.name)
  )
  const counts = sessionCounts(rows)
  const sessionId = selected.id
  const when = sessionTitle(sessionId)

  // Una sesión pasada está cerrada: cambiar un estado abre el diálogo, con el motivo opcional.
  function pick(name: string, mark: Attendance): void {
    if (rows.find((row) => row.name === name)?.mark === mark) {
      return
    }
    setDraft({
      person: name,
      when,
      to: mark,
      save: (reason) =>
        signer !== null && correctSessionMark(sessionId, name, mark, reason, signer),
      failText: signer === null ? noSignerText : notSavedText
    })
  }

  return (
    <section className="card overflow-hidden bg-base-100 shadow-sm">
      <div className="card-body gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-medium">{selected.courseName}</h2>
          <p className="text-sm text-base-content/60">{timeRangeLabel(selected.time)}</p>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <StatWell value={String(counts.p)} label={t('panel.counts.present')} />
          <StatWell value={String(counts.r)} label={t('panel.counts.late')} />
          <StatWell value={String(counts.a)} label={t('panel.counts.absent')} />
        </div>
      </div>
      <AttendanceTable
        rows={rows}
        when={when}
        changes={changes.filter((change) => change.sessionId === sessionId)}
        onOpen={openStudent}
        onMark={pick}
      />
      <CorrectionDialog draft={draft} onDone={() => setDraft(null)} />
    </section>
  )
}

type SortKey = 'name' | 'time' | 'mark'
type Sort = { key: SortKey; dir: 1 | -1 }

const markOrder: Record<Attendance, number> = {
  ausente: 0,
  retraso: 1,
  pendiente: 2,
  presente: 3
}

function compareRows(a: RosterRow, b: RosterRow, sort: Sort): number {
  const by =
    sort.key === 'name'
      ? compareByName(a.name, b.name)
      : sort.key === 'time'
        ? (a.time === '—' ? '99:99' : a.time).localeCompare(b.time === '—' ? '99:99' : b.time)
        : markOrder[a.mark] - markOrder[b.mark]
  if (by !== 0) {
    return by * sort.dir
  }
  return compareByName(a.name, b.name)
}

function SortHeader({
  label,
  column,
  sort,
  onChoose
}: {
  label: string
  column: SortKey
  sort: Sort
  onChoose: (key: SortKey) => void
}): React.JSX.Element {
  const on = sort.key === column
  return (
    <th aria-sort={on ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        className="group inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-inherit text-inherit"
        onClick={() => onChoose(column)}
      >
        {label}
        <svg
          viewBox="0 0 10 10"
          className={`size-2.5 ${on ? 'opacity-70' : 'opacity-25 group-hover:opacity-50'}`}
          fill="none"
          aria-hidden="true"
        >
          <path
            d={on && sort.dir === 1 ? 'M2 6.5 5 3.5 8 6.5' : 'M2 3.5 5 6.5 8 3.5'}
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </th>
  )
}

function StudentFile({ name }: { name: string }): React.JSX.Element {
  const t = useText()
  const sessionMarks = usePanelStore((state) => state.sessionMarks)
  const summary = studentSummary(name, sessionMarks)
  const history = studentHistory(name, sessionMarks)
  const justifications = studentJustifications(name, sessionMarks)

  return (
    <section className="card overflow-hidden bg-base-100 shadow-sm">
      <div className="card-body">
        <div className="grid grid-cols-3 gap-3">
          <StatWell value={summary.pct} label={t('panel.student.attendance')} />
          <StatWell value={String(summary.late)} label={t('panel.counts.late')} muteZero={false} />
          <StatWell
            value={String(summary.abs)}
            label={t('panel.student.absences')}
            muteZero={false}
          />
        </div>
      </div>
      <div className="border-t border-base-content/4 px-5 py-2">
        <StudentHistory entries={history} />
      </div>
      <div className="border-t border-base-content/4 px-5 py-2">
        <StudentJustifications entries={justifications} />
      </div>
    </section>
  )
}

function AttendanceTable({
  rows,
  when,
  changes,
  onOpen,
  onMark
}: {
  rows: RosterRow[]
  when: string
  changes: MarkChange[]
  onOpen: (name: string) => void
  onMark: (name: string, mark: Attendance) => void
}): React.JSX.Element {
  const t = useText()
  const [sort, setSort] = useState<Sort>({ key: 'name', dir: 1 })
  const ordered = [...rows].sort((a, b) => compareRows(a, b, sort))

  function choose(key: SortKey): void {
    setSort((current) =>
      current.key === key ? { key, dir: current.dir === 1 ? -1 : 1 } : { key, dir: 1 }
    )
  }

  return (
    <div className="overflow-x-auto border-t border-base-content/4">
      <table className="table table-roster table-spread">
        <thead>
          <tr>
            <SortHeader
              label={t('panel.table.student')}
              column="name"
              sort={sort}
              onChoose={choose}
            />
            <SortHeader
              label={t('panel.table.arrival')}
              column="time"
              sort={sort}
              onChoose={choose}
            />
            <SortHeader
              label={t('panel.table.status')}
              column="mark"
              sort={sort}
              onChoose={choose}
            />
          </tr>
        </thead>
        <tbody>
          {ordered.map((row) => (
            <tr key={row.name}>
              <td>
                <div className="flex w-full items-center gap-3">
                  <button
                    type="button"
                    aria-label={row.name}
                    className="flex cursor-pointer items-center gap-3 border-0 bg-transparent p-0 text-left font-medium text-inherit"
                    onClick={() => onOpen(row.name)}
                  >
                    <Avatar name={row.name} />
                    <span className="whitespace-nowrap">{row.name}</span>
                  </button>
                </div>
              </td>
              <td className="tabular-nums text-base-content/50">{shownTime(row.time)}</td>
              <td>
                <MarkControl
                  status={row.mark}
                  person={row.name}
                  when={when}
                  excuse={row.just}
                  changes={changes.filter((change) => change.student === row.name)}
                  onPick={(mark) => onMark(row.name, mark)}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function CloseDialog(): React.JSX.Element | null {
  const t = useText()
  const open = usePanelStore((state) => state.confirmClose)
  const cancelClose = usePanelStore((state) => state.cancelClose)
  const closeSession = usePanelStore((state) => state.closeSession)
  const backRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) {
      return
    }
    backRef.current?.focus()
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        cancelClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, cancelClose])

  if (!open) {
    return null
  }

  return (
    <div
      className="modal modal-open"
      role="dialog"
      aria-modal="true"
      aria-labelledby="close-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          cancelClose()
        }
      }}
    >
      <div className="modal-box popover-in">
        <h2 id="close-title" className="text-lg font-medium">
          {t('panel.close.title')}
        </h2>
        <p className="py-3">{t('panel.close.body')}</p>
        <div className="modal-action">
          <Button ref={backRef} type="button" onClick={cancelClose}>
            {t('common.back')}
          </Button>
          <Button type="button" tone="error" onClick={() => void closeSession()}>
            {t('panel.today.closeList')}
          </Button>
        </div>
      </div>
    </div>
  )
}

function TimeField({
  time,
  enabled,
  onCommit
}: {
  time: string
  enabled: boolean
  onCommit: (value: string) => void
}): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  const skip = useRef(false)
  // La hora con la que se abrió el campo: salir sin cambiarla no guarda nada.
  const opened = useRef('')

  if (!enabled) {
    return <span className="tabular-nums text-base-content/50">{shownTime(time)}</span>
  }
  if (draft === null) {
    return (
      <button
        type="button"
        className="cursor-pointer tabular-nums text-base-content/50 hover:text-base-content"
        onClick={(event) => {
          event.stopPropagation()
          // Escape quita el campo sin blur, así que el aviso de Escape anterior puede seguir puesto.
          skip.current = false
          opened.current = time === '—' ? '' : time
          setDraft(opened.current)
        }}
      >
        {shownTime(time)}
      </button>
    )
  }

  return (
    <input
      type="time"
      className="time-field"
      value={draft}
      autoFocus
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (skip.current) {
          skip.current = false
          return
        }
        // Mirar la hora y salir sin cambiarla no guarda nada: no deshace una marca hecha a mano.
        if (draft !== opened.current) {
          onCommit(draft)
        }
        setDraft(null)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.currentTarget.blur()
        }
        if (event.key === 'Escape') {
          skip.current = true
          setDraft(null)
        }
      }}
    />
  )
}
