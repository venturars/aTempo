import { create } from 'zustand'
import { webSessionRevision } from '../../auth/webSession'
import {
  invalidateWebSession,
  rehydrateWebSession,
  useSessionStore,
  verifyMismatchedWebSession
} from '../../session/sessionStore'
import type { NoticeSubmission, StudentNotice } from './studentNotices'
import { listStudentNotices, submitStudentNotice } from './studentNoticesApi'

// 'discarded': la sesión cambió o se cerró, así que la respuesta ya no es de quien mira.
export type SubmitNoticeOutcome = 'saved' | 'not-enrolled' | 'date-past' | 'error' | 'discarded'

type StudentNoticesState = {
  notices: StudentNotice[]
  status: 'idle' | 'loading' | 'ready' | 'error'
  loadNotices: () => Promise<void>
  submitNotice: (submission: NoticeSubmission) => Promise<SubmitNoticeOutcome>
}

const emptyNotices = {
  notices: [],
  status: 'idle'
} satisfies Partial<StudentNoticesState>

let pendingRequest: AbortController | null = null

function cancelPendingRequest(): void {
  pendingRequest?.abort()
  pendingRequest = null
}

// Dice si sigue la misma sesión que al empezar la petición.
function watchSession(): () => boolean {
  const { sessionVersion } = useSessionStore.getState()
  const revision = webSessionRevision()
  return () => {
    if (useSessionStore.getState().sessionVersion !== sessionVersion) return false
    if (webSessionRevision() === revision) return true
    invalidateWebSession()
    return false
  }
}

// Comprueba la cuenta y renueva la credencial si hace falta.
async function confirmIdentity(): Promise<boolean> {
  useSessionStore.setState({ needsVerification: true })
  return (await rehydrateWebSession({ historyOnly: true })) === 'current'
}

export const useStudentNoticesStore = create<StudentNoticesState>((set, get) => ({
  ...emptyNotices,
  loadNotices: async () => {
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
    const isSameSession = watchSession()
    const isCurrentRequest = (): boolean => request === pendingRequest && isSameSession()
    pendingRequest = request
    const previousStatus = get().status
    set({ status: 'loading' })

    if (session.needsVerification && !(await confirmIdentity())) {
      if (!isCurrentRequest()) return
      pendingRequest = null
      set({ status: 'error' })
      return
    }
    if (!isCurrentRequest()) return

    let result = await listStudentNotices(session.email, request.signal)
    if (!isCurrentRequest()) return
    let retried = false
    if (
      result.kind === 'signed-out' &&
      !useSessionStore.getState().isLoggingOut &&
      (await confirmIdentity())
    ) {
      if (!isCurrentRequest()) return
      retried = true
      result = await listStudentNotices(session.email, request.signal)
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
      set({ status: 'ready', notices: result.notices })
    } else {
      set({ status: 'error' })
    }
  },
  submitNotice: async (submission) => {
    const session = useSessionStore.getState()
    if (!session.isReady || session.profile !== 'student' || session.email === null) {
      return 'discarded'
    }
    const isSameSession = watchSession()

    if (session.needsVerification && !(await confirmIdentity())) {
      return isSameSession() ? 'error' : 'discarded'
    }
    if (!isSameSession()) return 'discarded'

    let result = await submitStudentNotice(session.email, submission)
    if (!isSameSession()) return 'discarded'
    if (result === 'signed-out') {
      if (useSessionStore.getState().isLoggingOut) return 'discarded'
      const renewed = await confirmIdentity()
      if (!isSameSession()) return 'discarded'
      if (!renewed) return 'error'
      result = await submitStudentNotice(session.email, submission)
      if (!isSameSession()) return 'discarded'
    }
    if (result === 'signed-out') {
      useSessionStore.getState().clearSession()
      return 'discarded'
    }
    if (result === 'session-changed') {
      invalidateWebSession()
      return 'discarded'
    }
    if (result === 'saved') {
      // Una lectura que empezó antes del envío no trae este aviso.
      cancelPendingRequest()
      void get().loadNotices()
    }
    return result
  }
}))

// Los avisos viven en memoria: se descartan al cerrar o cambiar de sesión.
useSessionStore.subscribe((state, previous) => {
  if (state.sessionVersion === previous.sessionVersion) return
  cancelPendingRequest()
  useStudentNoticesStore.setState(emptyNotices)
})
