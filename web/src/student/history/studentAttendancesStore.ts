import { useMemo } from 'react'
import { create } from 'zustand'
import { restoreStudentSession, useSessionStore } from '../../session/sessionStore'
import { clockTime, type AttendanceStatus } from '../attendanceStatus'
import { useFlashStore } from '../flashStore'
import type { ClassEntry } from '../studentExample'
import { listStudentAttendances, type StudentAttendance } from './studentAttendancesApi'

type StudentAttendancesState = {
  attendances: StudentAttendance[]
  status: 'idle' | 'loading' | 'ready' | 'error'
  confirmationArrival: string | null
  loadAttendances: () => Promise<void>
  refreshAfterCheckIn: (arrival: string | null) => void
  clearConfirmation: () => void
}

const emptyAttendances = {
  attendances: [],
  status: 'idle',
  confirmationArrival: null
} satisfies Partial<StudentAttendancesState>

let pendingRequest: AbortController | null = null

function cancelPendingRequest(): void {
  pendingRequest?.abort()
  pendingRequest = null
}

export const useStudentAttendancesStore = create<StudentAttendancesState>((set, get) => ({
  ...emptyAttendances,
  loadAttendances: async () => {
    const session = useSessionStore.getState()
    if (session.profile !== 'student' || session.isLoggingOut || pendingRequest !== null) return

    const request = new AbortController()
    pendingRequest = request
    set({ status: 'loading' })
    let result = await listStudentAttendances(request.signal)
    if (request !== pendingRequest) return
    if (result.kind === 'signed-out' && (await restoreStudentSession())) {
      if (request !== pendingRequest) return
      result = await listStudentAttendances(request.signal)
    }
    if (request !== pendingRequest) return
    pendingRequest = null
    if (result.kind === 'signed-out') {
      useSessionStore.getState().clearSession()
    } else if (result.kind === 'ready') {
      set({ status: 'ready', attendances: result.attendances })
    } else {
      set({ status: 'error' })
    }
  },
  refreshAfterCheckIn: (arrival) => {
    cancelPendingRequest()
    set({ confirmationArrival: arrival })
    void get().loadAttendances()
  },
  clearConfirmation: () => set({ confirmationArrival: null })
}))

useSessionStore.subscribe((state, previous) => {
  if (state.sessionVersion === previous.sessionVersion) return
  cancelPendingRequest()
  useStudentAttendancesStore.setState(emptyAttendances)
  useFlashStore.getState().clearFlash()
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
