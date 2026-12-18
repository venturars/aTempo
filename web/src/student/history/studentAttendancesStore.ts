import { useMemo } from 'react'
import { create } from 'zustand'
import { webSessionRevision } from '../../auth/webSession'
import {
  invalidateWebSession,
  rehydrateWebSession,
  useSessionStore,
  verifyMismatchedWebSession
} from '../../session/sessionStore'
import { attendanceClockTime, type AttendanceStatus } from '../attendanceStatus'
import { useFlashStore } from '../flashStore'
import type { ClassEntry } from '../studentExample'
import { listStudentAttendances, type StudentAttendance } from './studentAttendancesApi'

type CheckInReceipt = {
  classId: string | null
  sessionId: string | null
  date: string
  arrival: string
  status: 'presente' | 'tarde'
}
type ConfirmedClassSession = {
  classId: string | null
  sessionId: string
  date: string
}
type LegacyConfirmation = { sessionId: string; entryKey: string | null }

type StudentAttendancesState = {
  attendances: StudentAttendance[]
  status: 'idle' | 'loading' | 'ready' | 'error'
  checkInReceipt: CheckInReceipt | null
  confirmedClassSession: ConfirmedClassSession | null
  legacyConfirmation: LegacyConfirmation | null
  loadAttendances: () => Promise<void>
  refreshAfterCheckIn: (receipt: CheckInReceipt | null) => void
  prepareLegacyConfirmation: (sessionId: string) => void
  trackLegacyConfirmationEntry: (entryKey: string | null) => void
}

const emptyAttendances = {
  attendances: [],
  status: 'idle',
  checkInReceipt: null,
  confirmedClassSession: null,
  legacyConfirmation: null
} satisfies Partial<StudentAttendancesState>

let pendingRequest: AbortController | null = null
let refreshAfterLogout: { email: string | null; revision: string } | null = null
let checkInRevision: string | null = null
let restoringCheckIn: {
  revision: string
  checkInReceipt: CheckInReceipt | null
  confirmedClassSession: ConfirmedClassSession | null
  legacyConfirmation: LegacyConfirmation | null
} | null = null

function cancelPendingRequest(): void {
  pendingRequest?.abort()
  pendingRequest = null
}

export const useStudentAttendancesStore = create<StudentAttendancesState>((set, get) => ({
  ...emptyAttendances,
  loadAttendances: async () => {
    const session = useSessionStore.getState()
    if (
      !session.isReady ||
      session.profile !== 'student' ||
      session.email === null ||
      pendingRequest
    ) {
      return
    }

    const request = new AbortController()
    const revision = webSessionRevision()
    pendingRequest = request
    const previousStatus = get().status
    set({ status: 'loading' })

    async function confirmIdentity(): Promise<boolean> {
      set({ attendances: [] })
      useSessionStore.setState({ needsVerification: true })
      return (await rehydrateWebSession({ historyOnly: true })) === 'current'
    }

    function isCurrentRequest(): boolean {
      if (request !== pendingRequest) return false
      if (useSessionStore.getState().sessionVersion !== session.sessionVersion) return false
      if (webSessionRevision() === revision) return true
      invalidateWebSession()
      return false
    }

    if (session.needsVerification && !(await confirmIdentity())) {
      if (!isCurrentRequest()) return
      pendingRequest = null
      set({ status: 'error' })
      return
    }
    if (!isCurrentRequest()) return

    let result = await listStudentAttendances(session.email, request.signal)
    if (!isCurrentRequest()) return
    let retried = false
    if (
      result.kind === 'signed-out' &&
      !useSessionStore.getState().isLoggingOut &&
      (await confirmIdentity())
    ) {
      if (!isCurrentRequest()) return
      retried = true
      result = await listStudentAttendances(session.email, request.signal)
    }
    if (!isCurrentRequest()) return
    if (result.kind === 'identity-mismatch') {
      verifyMismatchedWebSession()
      return
    }
    if (result.kind === 'identity-unavailable') await confirmIdentity()
    if (!isCurrentRequest()) return

    pendingRequest = null
    if (result.kind === 'signed-out') {
      const currentSession = useSessionStore.getState()
      if (currentSession.isLoggingOut) {
        set({ status: previousStatus === 'ready' ? 'ready' : 'error' })
        return
      }
      if (retried) {
        currentSession.clearSession()
        return
      }
    }
    if (result.kind === 'ready') {
      const receipt = get().checkInReceipt
      set({
        status: 'ready',
        attendances: result.attendances,
        checkInReceipt: receipt?.sessionId === null ? receipt : null
      })
    } else {
      set({ status: 'error' })
    }
  },
  refreshAfterCheckIn: (receipt) => {
    const { email, isLoggingOut } = useSessionStore.getState()
    if (isLoggingOut) {
      refreshAfterLogout = { email, revision: webSessionRevision() }
      return
    }
    // Solo una lectura posterior puede reconciliar el comprobante recién confirmado.
    cancelPendingRequest()
    if (receipt !== null) {
      checkInRevision = webSessionRevision()
      const { date, sessionId, classId } = receipt
      set({
        checkInReceipt: receipt,
        confirmedClassSession: sessionId === null ? null : { date, sessionId, classId }
      })
    }
    void get().loadAttendances()
  },
  prepareLegacyConfirmation: (sessionId) => {
    set({ legacyConfirmation: { sessionId, entryKey: null } })
  },
  trackLegacyConfirmationEntry: (entryKey) => {
    const { legacyConfirmation } = get()
    if (legacyConfirmation !== null) {
      if (
        entryKey === null ||
        (legacyConfirmation.entryKey !== null && legacyConfirmation.entryKey !== entryKey)
      ) {
        set({ legacyConfirmation: null })
      } else if (legacyConfirmation.entryKey === null) {
        set({ legacyConfirmation: { ...legacyConfirmation, entryKey } })
      }
    }
    if (
      restoringCheckIn?.legacyConfirmation &&
      restoringCheckIn.legacyConfirmation.entryKey !== entryKey
    ) {
      restoringCheckIn.legacyConfirmation = null
    }
  }
}))

useSessionStore.subscribe((state, previous) => {
  if (state.sessionVersion !== previous.sessionVersion) {
    restoringCheckIn = null
    // Al volver con Atrás, oculta la llegada hasta comprobar la misma sesión.
    if (
      state.requiredVerification?.reason === 'restored' &&
      checkInRevision === webSessionRevision()
    ) {
      const { checkInReceipt, confirmedClassSession, legacyConfirmation } =
        useStudentAttendancesStore.getState()
      restoringCheckIn = {
        revision: checkInRevision,
        checkInReceipt,
        confirmedClassSession,
        legacyConfirmation
      }
    }
    checkInRevision = null
    refreshAfterLogout = null
    cancelPendingRequest()
    useStudentAttendancesStore.setState(emptyAttendances)
    useFlashStore.getState().clearFlash()
    return
  }
  if (state.isReady && restoringCheckIn !== null) {
    const { revision, ...checkIn } = restoringCheckIn
    restoringCheckIn = null
    if (
      state.profile === 'student' &&
      state.email === previous.email &&
      revision === webSessionRevision()
    ) {
      checkInRevision = revision
      useStudentAttendancesStore.setState(checkIn)
    }
  }
  if (!previous.isLoggingOut || state.isLoggingOut || refreshAfterLogout === null) return
  const { email, revision } = refreshAfterLogout
  refreshAfterLogout = null
  if (state.email === email && webSessionRevision() === revision) {
    useStudentAttendancesStore.getState().refreshAfterCheckIn(null)
  }
})

export type StudentHistoryEntry = ClassEntry & { sessionId: string }

const historyStatus: Record<StudentAttendance['status'], AttendanceStatus> = {
  present: 'presente',
  late: 'tarde',
  absent: 'ausente'
}

export function useStudentAttendanceHistory(): StudentHistoryEntry[] {
  const attendances = useStudentAttendancesStore((state) => state.attendances)
  return useMemo(
    () =>
      attendances.map(({ sessionId, date, checkedInAt, status }) => ({
        sessionId,
        date,
        arrival: checkedInAt === null ? null : attendanceClockTime(checkedInAt, sessionId),
        status: historyStatus[status]
      })),
    [attendances]
  )
}
