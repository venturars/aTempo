import { useMemo } from 'react'
import { create } from 'zustand'
import { webSessionRevision } from '../../auth/webSession'
import {
  invalidateWebSession,
  rehydrateWebSession,
  useSessionStore
} from '../../session/sessionStore'
import { clockTime, type AttendanceStatus } from '../attendanceStatus'
import { useFlashStore } from '../flashStore'
import type { ClassEntry } from '../studentExample'
import { listStudentAttendances, type StudentAttendance } from './studentAttendancesApi'

type CheckInReceipt = { classId: string; sessionId: string | null; date: string; arrival: string }

type StudentAttendancesState = {
  attendances: StudentAttendance[]
  status: 'idle' | 'loading' | 'ready' | 'error'
  checkInReceipt: CheckInReceipt | null
  confirmationSessionId: string | null
  loadAttendances: () => Promise<void>
  refreshAfterCheckIn: (receipt: CheckInReceipt | null) => void
  setConfirmationSessionId: (sessionId: string | null) => void
}

const emptyAttendances = {
  attendances: [],
  status: 'idle',
  checkInReceipt: null,
  confirmationSessionId: null
} satisfies Partial<StudentAttendancesState>

let pendingRequest: AbortController | null = null
let refreshAfterLogout: { email: string | null; revision: string } | null = null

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
      return (await rehydrateWebSession()) === 'current'
    }

    function isCurrentRequest(): boolean {
      if (request !== pendingRequest) return false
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
    if (result.kind === 'signed-out' && useSessionStore.getState().isLoggingOut) {
      pendingRequest = null
      set({ status: previousStatus === 'ready' ? 'ready' : 'error' })
      return
    }
    if (result.kind === 'signed-out' && (await confirmIdentity())) {
      if (!isCurrentRequest()) return
      result = await listStudentAttendances(session.email, request.signal)
    }
    if (!isCurrentRequest()) return
    if (result.kind === 'identity-mismatch') await confirmIdentity()
    if (!isCurrentRequest()) return

    pendingRequest = null
    if (result.kind === 'ready') {
      set({ status: 'ready', attendances: result.attendances, checkInReceipt: null })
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
    if (receipt !== null) set({ checkInReceipt: receipt })
    void get().loadAttendances()
  },
  setConfirmationSessionId: (confirmationSessionId) => set({ confirmationSessionId })
}))

useSessionStore.subscribe((state, previous) => {
  if (state.sessionVersion !== previous.sessionVersion) {
    refreshAfterLogout = null
    cancelPendingRequest()
    useStudentAttendancesStore.setState(emptyAttendances)
    useFlashStore.getState().clearFlash()
    return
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
        arrival: checkedInAt === null ? null : clockTime(checkedInAt),
        status: historyStatus[status]
      })),
    [attendances]
  )
}
