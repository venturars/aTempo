import { create } from 'zustand'
import { getApiClient, getDemoControls } from '../api/client'
import {
  ApiError,
  isConnectionError,
  type AttendanceCorrection,
  type AttendanceRecord,
  type CheckInCode,
  type ErrorCode,
  type Session
} from '../api/contract'
import { arrivalStatus, checkedInByStudent } from '../api/attendanceRules'
import {
  atSessionTime,
  atSessionTimeInZone,
  clockTimeInSession,
  clockTime,
  dayOf,
  isClockTime,
  localDay
} from '../api/isoTime'
import { usesHttpTransport } from '../api/transportMode'
import type { TextKey } from '../lang/messages'
import { text } from '../lang/useText'
import { teacherDemoAccount } from '../login/teacherDemoAccount'
import { useSessionStore } from '../session/sessionStore'
import { correctedStatusOf, isEditablePhase, markOf, phaseOf } from './apiValues'
import type { TrendScope } from './trends'
import { sessionsListDemo, type Attendance, type Phase, type SessionMarkBook } from './roster'

export type PanelTab = 0 | 1 | 2 | 3
export type StatsSection = 'table' | 'trends'
export type TodayLoad = 'loading' | 'ready' | 'empty' | 'denied' | 'failed' | 'signedOut'

type AttendanceRefresh = 'attendances' | 'session'

export type TodayStudent = {
  studentId: string
  name: string
}

// Un cambio de estado. Se guarda quién, cuándo y por qué, si hay motivo
// (principles.md, sección 11: las correcciones conservan su historial de auditoría).
export type MarkChange = {
  // Id de la sesión: el de la API en Hoy, o el de roster.ts en Sesiones.
  sessionId: string
  student: string
  from: Attendance
  to: Attendance
  reason: string
  by: string
  at: number
}

// En Sesiones solo se corrige a Presente, Tarde o Ausente. El motivo es opcional.
function canCorrect(from: Attendance, to: Attendance): boolean {
  return from !== to && to !== 'pendiente'
}

function signerName(): string {
  return useSessionStore.getState().name ?? teacherDemoAccount.name
}

export type CorrectionError = { key: TextKey } | { apiText: string }

export function correctionErrorText(error: CorrectionError): string {
  return 'key' in error ? text(error.key) : error.apiText
}

export type PendingCorrection = {
  studentId: string
  name: string
  correction: Omit<AttendanceCorrection, 'reason'>
}

type PanelState = {
  tab: PanelTab
  todayLoad: TodayLoad
  // Cuenta los descartes de Hoy: cada uno pide una lectura nueva aunque todayLoad no cambie.
  todayResets: number
  sessions: Session[]
  selectedSessionId: string | null
  session: Session | null
  students: TodayStudent[]
  records: Record<string, AttendanceRecord>
  checkInCode: CheckInCode | null
  busy: boolean
  todayError: TextKey | null
  attendanceRefreshPending: AttendanceRefresh | null
  canSimulateArrival: boolean
  pendingCorrection: PendingCorrection | null
  correctionError: CorrectionError | null
  sessionMarks: SessionMarkBook
  changes: MarkChange[]
  classId: string | null
  studentName: string | null
  // Ficha abierta desde las estadísticas con conexión.
  statsStudentId: string | null
  openStatsStudent: (studentId: string) => void
  clearStatsSelection: () => void
  confirmClose: boolean
  statsDateMode: 'range' | 'days'
  statsDates: string[] | null
  statsScroll: number
  statsSection: StatsSection
  trendsScope: TrendScope
  trendsStudent: string | null
  setStatsSection: (section: StatsSection) => void
  setTrendsScope: (scope: TrendScope) => void
  setTrendsStudent: (student: string) => void
  setStatsDateMode: (mode: 'range' | 'days') => void
  setStatsDates: (dates: string[]) => void
  setStatsScroll: (scroll: number) => void
  setTab: (tab: PanelTab) => void
  loadToday: () => Promise<void>
  selectSession: (sessionId: string) => Promise<void>
  resetToday: () => void
  openSession: () => Promise<void>
  askClose: () => void
  cancelClose: () => void
  closeSession: () => Promise<void>
  reopenSession: () => Promise<void>
  refreshCheckInCode: () => Promise<boolean>
  refreshAttendances: () => Promise<void>
  simulateArrival: () => Promise<void>
  requestMark: (studentId: string, mark: Attendance) => void
  requestTime: (studentId: string, time: string) => void
  saveCorrection: (reason: string) => Promise<void>
  cancelCorrection: () => void
  correctSessionMark: (
    sessionId: string,
    name: string,
    mark: Attendance,
    reason: string,
    by: string
  ) => boolean
  openClass: (id: string) => void
  openStudent: (name: string) => void
  goBack: () => void
}

export function todayPhase(state: Pick<PanelState, 'session'>): Phase {
  return state.session === null ? 'programada' : phaseOf(state.session.state)
}

export function todayMark(
  state: Pick<PanelState, 'session' | 'records'>,
  studentId: string
): Attendance | 'none' {
  if (!isEditablePhase(todayPhase(state))) {
    return 'none'
  }
  const record = state.records[studentId]
  return record === undefined ? 'pendiente' : markOf(record.status)
}

export function todayArrival(
  { records, session }: Pick<PanelState, 'records' | 'session'>,
  studentId: string
): string {
  const checkedInAt = records[studentId]?.checkedInAt
  if (!checkedInAt) return '—'
  return session === null || !usesHttpTransport()
    ? clockTime(checkedInAt)
    : clockTimeInSession(checkedInAt, session)
}

const errorMessages: Partial<Record<ErrorCode, TextKey>> = {
  NETWORK_ERROR: 'panel.errors.network',
  NETWORK_TIMEOUT: 'panel.errors.timeout',
  FORBIDDEN: 'panel.errors.forbidden',
  SESSION_NOT_FOUND: 'panel.errors.sessionNotFound',
  COURSE_NOT_FOUND: 'panel.errors.courseNotFound',
  STUDENT_NOT_ENROLLED: 'panel.errors.studentNotEnrolled',
  SESSION_NOT_SCHEDULED: 'panel.errors.sessionNotScheduled',
  SESSION_NOT_TODAY: 'panel.errors.sessionNotToday',
  SESSION_NOT_OPEN: 'panel.errors.sessionNotOpen',
  SESSION_NOT_EDITABLE: 'panel.errors.sessionNotEditable',
  VALIDATION_FAILED: 'panel.errors.validationFailed',
  TOO_MANY_REQUESTS: 'panel.errors.tooManyRequests',
  SERVICE_UNAVAILABLE: 'panel.errors.generic'
}

const genericMessage: TextKey = 'panel.errors.generic'

export function errorMessage(error: unknown): TextKey {
  if (error instanceof ApiError) {
    return errorMessages[error.code] ?? genericMessage
  }
  return genericMessage
}

function hasCode(error: unknown, code: ErrorCode): boolean {
  return error instanceof ApiError && error.code === code
}

function correctionErrorMessage(error: unknown): CorrectionError {
  if (error instanceof ApiError && error.details.length > 0) {
    return { apiText: error.details.map((detail) => detail.message).join(' ') }
  }
  return { key: errorMessage(error) }
}

function keepsCorrection(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    !hasCode(error, 'REQUEST_CANCELLED') &&
    !hasCode(error, 'UNAUTHENTICATED') &&
    error.statusCode !== 404 &&
    error.statusCode !== 409
  )
}

function needsReread(error: unknown): boolean {
  return (
    (error instanceof ApiError && (error.statusCode === 409 || error.statusCode === 404)) ||
    (isConnectionError(error) && !hasCode(error, 'REQUEST_CANCELLED'))
  )
}

type CodeResult = {
  code: CheckInCode | null
  error: unknown
}

function attendanceData(records: AttendanceRecord[]): Pick<PanelState, 'students' | 'records'> {
  return {
    students: records.map(({ studentId, name }) => ({ studentId, name })),
    records: Object.fromEntries(records.map((record) => [record.studentId, record]))
  }
}

const emptySelectedSession = {
  session: null,
  students: [],
  records: {},
  checkInCode: null,
  busy: false,
  todayError: null,
  attendanceRefreshPending: null,
  canSimulateArrival: false,
  pendingCorrection: null,
  correctionError: null,
  confirmClose: false
}

export const usePanelStore = create<PanelState>((set, get) => {
  let todayRequest: Promise<void> | null = null
  let attendanceRequest: AbortController | null = null
  let todayReads = new AbortController()
  let codeRequest = 0
  let recoveryCodeRequest: {
    session: Session
    signal: AbortSignal
    promise: Promise<void>
  } | null = null

  function invalidateTodayReads(): AbortSignal {
    attendanceRequest?.abort()
    attendanceRequest = null
    todayReads.abort()
    todayReads = new AbortController()
    recoveryCodeRequest = null
    return todayReads.signal
  }

  function updateDemo(): void {
    const session = get().session
    const demo = getDemoControls()
    set({
      canSimulateArrival:
        session !== null && session.state === 'open' && demo !== null
          ? demo.hasNextArrival(session.id)
          : false
    })
  }

  async function fetchCode(sessionId: string, signal?: AbortSignal): Promise<CodeResult> {
    try {
      return { code: await getApiClient().getCheckInCode(sessionId, { signal }), error: null }
    } catch (error) {
      return { code: null, error }
    }
  }

  function handleAccessError(error: unknown, retryMissing = true): boolean {
    const signedOut = hasCode(error, 'UNAUTHENTICATED')
    if (hasCode(error, 'SESSION_NOT_FOUND')) {
      invalidateTodayReads()
      set({
        ...emptySelectedSession,
        sessions: [],
        selectedSessionId: null,
        todayLoad: retryMissing ? 'loading' : 'failed',
        todayError: retryMissing ? null : errorMessage(error)
      })
      if (retryMissing) {
        todayRequest = null
        void loadSessionRequest(undefined, true)
      }
      return true
    }
    if (!signedOut && !hasCode(error, 'FORBIDDEN')) return false
    invalidateTodayReads()
    set({
      ...emptySelectedSession,
      todayLoad: signedOut ? 'signedOut' : 'denied',
      todayError: signedOut ? null : errorMessage(error)
    })
    return true
  }

  function showCodeError(error: unknown): void {
    if (error === null || hasCode(error, 'REQUEST_CANCELLED')) {
      return
    }
    if (handleAccessError(error)) return
    if (get().todayError === null) {
      set({ todayError: errorMessage(error) })
    }
  }

  async function refreshSessionCode(session: Session, recovering = false): Promise<void> {
    const signal = todayReads.signal
    const request = ++codeRequest
    const result = await fetchCode(session.id, signal)
    if (
      signal.aborted ||
      request !== codeRequest ||
      get().session !== session ||
      get().todayLoad !== 'ready'
    ) {
      return
    }
    if (result.code !== null) {
      set({ checkInCode: result.code })
    } else if (hasCode(result.error, 'SESSION_NOT_OPEN')) {
      await reloadSession(session.id, () => !signal.aborted && get().session === session, signal)
      return
    }
    if (
      !recovering ||
      hasCode(result.error, 'UNAUTHENTICATED') ||
      hasCode(result.error, 'FORBIDDEN') ||
      hasCode(result.error, 'SESSION_NOT_FOUND')
    ) {
      showCodeError(result.error)
    }
  }

  async function showSession(
    session: Session,
    isCurrent: () => boolean,
    { signal, recovering = false }: { signal: AbortSignal; recovering?: boolean }
  ): Promise<void> {
    if (!isCurrent()) return

    const client = getApiClient()
    if (session.state === 'scheduled') {
      const students = await client.listCourseStudents(session.courseId, { signal })
      if (!isCurrent()) return
      set({
        session,
        students: students.map(({ studentId, name }) => ({ studentId, name })),
        records: {},
        checkInCode: null,
        todayLoad: 'ready',
        attendanceRefreshPending: null
      })
      updateDemo()
      return
    }
    const noCode: CodeResult = { code: null, error: null }
    const [records, codeResult] = await Promise.all([
      client.listAttendances(session.id, { signal }),
      session.state === 'open' && !recovering
        ? fetchCode(session.id, signal)
        : Promise.resolve(noCode)
    ])
    if (!isCurrent()) return

    const { session: previousSession, checkInCode } = get()
    const keepsCode =
      recovering &&
      session.state === 'open' &&
      previousSession?.id === session.id &&
      previousSession.state === 'open' &&
      checkInCode !== null &&
      Date.parse(checkInCode.expiresAt) > Date.now()
    set({
      session,
      ...attendanceData(records),
      checkInCode: keepsCode ? checkInCode : codeResult.code,
      todayLoad: 'ready',
      attendanceRefreshPending: null
    })
    if (recovering && session.state === 'open') {
      const signal = todayReads.signal
      const promise = refreshSessionCode(session, true).finally(() => {
        if (recoveryCodeRequest?.promise === promise) {
          recoveryCodeRequest = null
        }
      })
      recoveryCodeRequest = { session, signal, promise }
    } else {
      showCodeError(codeResult.error)
    }
    updateDemo()
  }

  function markRefreshPending(kind: AttendanceRefresh, error: unknown): void {
    if (!hasCode(error, 'REQUEST_CANCELLED') && get().attendanceRefreshPending !== kind) {
      set({ attendanceRefreshPending: kind })
    }
  }

  async function reloadSession(
    sessionId: string,
    isCurrent: () => boolean,
    signal = todayReads.signal
  ): Promise<void> {
    try {
      const session = await getApiClient().getSession(sessionId, { signal })
      await showSession(session, isCurrent, { signal, recovering: true })
    } catch (error) {
      if (!isCurrent() || handleAccessError(error)) return
      if (hasCode(error, 'SESSION_NOT_FOUND')) {
        set({ ...emptySelectedSession, todayLoad: 'failed', todayError: errorMessage(error) })
      } else {
        markRefreshPending('session', error)
      }
    }
  }

  async function showFailure(
    error: unknown,
    sessionId: string,
    isCurrent: () => boolean
  ): Promise<void> {
    if (!isCurrent() || hasCode(error, 'REQUEST_CANCELLED')) {
      return
    }
    if (handleAccessError(error)) return
    set({ todayError: errorMessage(error) })
    if (needsReread(error)) {
      await reloadSession(sessionId, isCurrent)
    }
  }

  async function loadSessions(selectedId?: string, retryingMissing = false): Promise<void> {
    const signal = invalidateTodayReads()
    const isCurrent = (): boolean => !signal.aborted
    set({ ...emptySelectedSession, todayLoad: 'loading', studentName: null })
    try {
      const connected = usesHttpTransport()
      const client = getApiClient()
      let { sessions, selectedSessionId } = get()
      if (selectedId === undefined) {
        const today = localDay()
        sessions = await client.listSessions(connected ? undefined : today, { signal })
        if (!isCurrent()) return
        selectedSessionId =
          sessions.find(({ id }) => id === selectedSessionId)?.id ??
          sessions.find(({ startsAt }) => dayOf(startsAt) === today)?.id ??
          sessions.find(({ startsAt }) => dayOf(startsAt) > today)?.id ??
          sessions.at(-1)?.id ??
          null
        set({ sessions, selectedSessionId })
      } else {
        selectedSessionId = selectedId
        set({ selectedSessionId })
      }
      if (selectedSessionId === null) {
        set({ todayLoad: 'empty' })
        return
      }
      const session = connected
        ? await client.getSession(selectedSessionId, { signal })
        : sessions.find(({ id }) => id === selectedSessionId)
      if (!isCurrent()) return
      if (session?.id !== selectedSessionId) {
        throw new ApiError(404, 'Not Found', 'SESSION_NOT_FOUND', 'La sesión no existe.')
      }
      await showSession(session, isCurrent, { signal })
    } catch (error) {
      if (
        !isCurrent() ||
        hasCode(error, 'REQUEST_CANCELLED') ||
        handleAccessError(error, !retryingMissing)
      )
        return
      set({ todayLoad: 'failed', todayError: errorMessage(error) })
    }
  }

  function loadSessionRequest(selectedId?: string, retryingMissing = false): Promise<void> {
    const request = loadSessions(selectedId, retryingMissing).finally(() => {
      if (todayRequest === request) todayRequest = null
    })
    todayRequest = request
    return request
  }

  async function changeTodaySession(
    change: (sessionId: string, signal: AbortSignal) => Promise<Session>
  ): Promise<void> {
    const { session, busy } = get()
    if (session === null || busy) return

    const signal = invalidateTodayReads()
    const isCurrent = (): boolean => !signal.aborted
    set({ busy: true, todayError: null })
    try {
      const changed = await change(session.id, signal)
      if (!isCurrent()) return
      if (changed.id !== session.id) {
        throw new ApiError(404, 'Not Found', 'SESSION_NOT_FOUND', 'La sesión no existe.')
      }
      await showSession(changed, isCurrent, { signal })
    } catch (error) {
      await showFailure(error, session.id, isCurrent)
    } finally {
      if (isCurrent()) set({ busy: false })
    }
  }

  return {
    tab: 0,
    todayLoad: 'loading',
    todayResets: 0,
    ...emptySelectedSession,
    sessions: [],
    selectedSessionId: null,
    sessionMarks: {},
    changes: [],
    classId: null,
    studentName: null,
    statsStudentId: null,
    openStatsStudent: (studentId) => set({ statsStudentId: studentId }),
    clearStatsSelection: () =>
      set({ statsDates: null, statsScroll: 0, statsStudentId: null, trendsStudent: null }),
    confirmClose: false,
    statsDateMode: 'range',
    statsDates: null,
    statsScroll: 0,
    statsSection: 'table',
    trendsScope: 'class',
    trendsStudent: null,
    setStatsSection: (section) => set({ statsSection: section }),
    setTrendsScope: (scope) => set({ trendsScope: scope }),
    setTrendsStudent: (student) => set({ trendsStudent: student }),
    setStatsDateMode: (mode) => set({ statsDateMode: mode }),
    setStatsDates: (dates) => set({ statsDates: dates, statsScroll: 0 }),
    setStatsScroll: (scroll) => set({ statsScroll: scroll }),
    setTab: (tab) => {
      set({ tab, studentName: null, statsStudentId: null, classId: null, confirmClose: false })
    },
    loadToday: () => todayRequest ?? loadSessionRequest(),
    selectSession: (sessionId) => {
      const { selectedSessionId, sessions, todayLoad, busy, pendingCorrection, confirmClose } =
        get()
      if (
        busy ||
        pendingCorrection !== null ||
        confirmClose ||
        (sessionId === selectedSessionId && todayLoad !== 'failed' && todayLoad !== 'denied') ||
        !sessions.some(({ id }) => id === sessionId)
      ) {
        return Promise.resolve()
      }
      return loadSessionRequest(sessionId)
    },
    resetToday: () => {
      invalidateTodayReads()
      todayRequest = null
      set({
        ...emptySelectedSession,
        todayLoad: 'loading',
        todayResets: get().todayResets + 1,
        sessions: [],
        selectedSessionId: null,
        studentName: null,
        classId: null,
        sessionMarks: {},
        changes: []
      })
    },
    openSession: () =>
      changeTodaySession((sessionId, signal) => getApiClient().openSession(sessionId, { signal })),
    askClose: () => {
      set({ confirmClose: true })
    },
    cancelClose: () => {
      set({ confirmClose: false })
    },
    closeSession: async () => {
      set({ confirmClose: false })
      await changeTodaySession((sessionId, signal) =>
        getApiClient().closeSession(sessionId, { signal })
      )
    },
    reopenSession: async () => {
      const demo = getDemoControls()
      if (demo !== null) {
        await changeTodaySession((sessionId) => demo.reopenSession(sessionId))
      }
    },
    refreshCheckInCode: async () => {
      const { session, busy, checkInCode } = get()
      if (session === null || session.state !== 'open' || busy) {
        return false
      }
      const recovery = recoveryCodeRequest
      if (
        checkInCode === null &&
        recovery?.session === session &&
        recovery.signal === todayReads.signal
      ) {
        await recovery.promise
      } else {
        await refreshSessionCode(session)
      }
      return true
    },
    // Con la lista abierta, las llegadas de los alumnos (POST /check-ins desde la web) entran en el
    // servidor sin que el profesor haga nada: el panel vuelve a leer la lista cada pocos segundos.
    refreshAttendances: async () => {
      const { session, busy, todayLoad, attendanceRefreshPending } = get()
      const needsSession = attendanceRefreshPending === 'session'
      if (session === null || busy || todayLoad !== 'ready' || attendanceRequest !== null) return
      if (session.state !== 'open' && !needsSession) return

      const request = new AbortController()
      attendanceRequest = request
      const isCurrent = (): boolean =>
        attendanceRequest === request &&
        !get().busy &&
        get().todayLoad === 'ready' &&
        get().session === session
      try {
        if (needsSession) {
          await reloadSession(session.id, isCurrent, request.signal)
          return
        }
        const currentSession = await getApiClient().getSession(session.id, {
          signal: request.signal
        })
        if (!isCurrent()) return
        if (currentSession.state !== session.state) {
          await showSession(currentSession, isCurrent, { signal: request.signal })
          return
        }
        const records = await getApiClient().listAttendances(session.id, { signal: request.signal })
        if (!isCurrent()) return
        set({ ...attendanceData(records), attendanceRefreshPending: null })
        updateDemo()
      } catch (error) {
        if (isCurrent() && !handleAccessError(error)) markRefreshPending('attendances', error)
      } finally {
        if (attendanceRequest === request) {
          attendanceRequest = null
          request.abort()
        }
      }
    },
    simulateArrival: async () => {
      const session = get().session
      const demo = getDemoControls()
      if (session === null || demo === null || get().busy) {
        return
      }
      const signal = invalidateTodayReads()
      const isCurrent = (): boolean => !signal.aborted
      set({ busy: true, todayError: null })
      try {
        const record = await demo.simulateNextArrival(session.id)
        if (isCurrent() && record !== null) {
          set((state) => ({ records: { ...state.records, [record.studentId]: record } }))
        }
      } catch (error) {
        await showFailure(error, session.id, isCurrent)
      } finally {
        if (isCurrent()) {
          set({ busy: false })
          updateDemo()
        }
      }
    },
    requestMark: (studentId, mark) => {
      const state = get()
      const status = correctedStatusOf(mark)
      const record = state.records[studentId]
      if (state.busy || state.pendingCorrection !== null) {
        return
      }
      if (status === null || record === undefined || !isEditablePhase(todayPhase(state))) {
        return
      }
      if (record.status === status) {
        return
      }
      if (status === 'absent' && checkedInByStudent(record)) {
        return
      }
      set({
        pendingCorrection: { studentId, name: record.name, correction: { status } },
        correctionError: null
      })
    },
    requestTime: (studentId, time) => {
      const { session, busy, pendingCorrection } = get()
      const record = get().records[studentId]
      if (busy || pendingCorrection !== null) {
        return
      }
      if (session === null || record === undefined || !isClockTime(time)) {
        return
      }
      if (!isEditablePhase(phaseOf(session.state))) {
        return
      }
      if (record.status !== 'present' && record.status !== 'late') {
        return
      }
      const checkedInAt = session.timeZone
        ? atSessionTimeInZone(session.startsAt, time, session.timeZone, record.checkedInAt)
        : atSessionTime(session.startsAt, time)
      if (checkedInAt === null) {
        set({ todayError: 'panel.errors.validationFailed' })
        return
      }
      const status = session.timeZone
        ? Date.parse(checkedInAt) <= Date.parse(session.startsAt) + session.lateMinutes * 60_000
          ? 'present'
          : 'late'
        : arrivalStatus(session, time)
      set({
        correctionError: null,
        pendingCorrection: {
          studentId,
          name: record.name,
          correction: {
            status,
            checkedInAt
          }
        }
      })
    },
    saveCorrection: async (reason) => {
      const pending = get().pendingCorrection
      const session = get().session
      if (pending === null || session === null || get().busy) {
        return
      }
      const signal = invalidateTodayReads()
      const isCurrent = (): boolean => !signal.aborted
      set({ busy: true, todayError: null, correctionError: null })
      try {
        const record = await getApiClient().correctAttendance(
          session.id,
          pending.studentId,
          {
            ...pending.correction,
            ...(reason.trim() === '' ? {} : { reason: reason.trim() })
          },
          { signal }
        )
        if (!isCurrent()) return
        const previous = get().records[pending.studentId]
        set((state) => ({
          records: { ...state.records, [record.studentId]: record },
          pendingCorrection: null,
          changes:
            previous === undefined || previous.status === record.status
              ? state.changes
              : [
                  ...state.changes,
                  {
                    sessionId: session.id,
                    student: record.name,
                    from: markOf(previous.status),
                    to: markOf(record.status),
                    reason: reason.trim(),
                    by: signerName(),
                    at: Date.now()
                  }
                ]
        }))
      } catch (error) {
        if (!isCurrent() || handleAccessError(error)) return
        if (keepsCorrection(error)) {
          set({ correctionError: correctionErrorMessage(error) })
          if (needsReread(error)) {
            await reloadSession(session.id, isCurrent)
          }
        } else {
          set({ pendingCorrection: null })
          await showFailure(error, session.id, isCurrent)
        }
      } finally {
        if (isCurrent()) {
          set({ busy: false })
          updateDemo()
        }
      }
    },
    cancelCorrection: () => {
      if (get().busy) {
        return
      }
      set({ pendingCorrection: null, correctionError: null })
    },
    correctSessionMark: (sessionId, name, mark, reason, by) => {
      const state = get()
      const row = sessionsListDemo
        .find((session) => session.id === sessionId && !session.cancel)
        ?.rows?.find((item) => item.name === name)
      const from = state.sessionMarks[sessionId]?.[name] ?? row?.mark
      if (row === undefined || from === undefined || !canCorrect(from, mark)) {
        return false
      }
      set({
        sessionMarks: {
          ...state.sessionMarks,
          [sessionId]: { ...state.sessionMarks[sessionId], [name]: mark }
        },
        changes: [
          ...state.changes,
          {
            sessionId,
            student: name,
            from,
            to: mark,
            reason: reason.trim(),
            by,
            at: Date.now()
          }
        ]
      })
      return true
    },
    openClass: (id) => {
      set({ classId: id, studentName: null })
    },
    openStudent: (name) => {
      set({ studentName: name })
    },
    goBack: () => {
      if (get().statsStudentId !== null) {
        set({ statsStudentId: null })
        return
      }
      if (get().studentName !== null) {
        set({ studentName: null })
        return
      }
      set({ classId: null })
    }
  }
})
