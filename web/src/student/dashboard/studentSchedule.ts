import { useEffect, useState } from 'react'
import { withSessionCookieLock } from '../../auth/sessionCookieLock'
import { webSessionRevision } from '../../auth/webSession'
import { rehydrateWebSession, useSessionStore } from '../../session/sessionStore'
import { apiUrl } from '../../shared/apiUrl'
import { isScheduledSessionId } from '../classCode'
import { isStudentDate } from '../studentDate'

export type ScheduledClass = {
  session_id: string
  date: string
  starts_at: string
  course_name: string
}

type ScheduleResult =
  | { kind: 'ready'; session: ScheduledClass | null; openSessions: ScheduledClass[]; requiresSelection: boolean }
  | { kind: 'loading' }
  | { kind: 'error' }

function isScheduledClass(value: unknown): value is ScheduledClass {
  if (typeof value !== 'object' || value === null) return false
  const { session_id, date, starts_at, course_name } = value as Record<string, unknown>
  return (
    isScheduledSessionId(session_id) &&
    isStudentDate(date) &&
    typeof starts_at === 'string' &&
    /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(starts_at) &&
    typeof course_name === 'string' &&
    course_name.trim() !== ''
  )
}

async function readSchedule(
  revision: string,
  signal: AbortSignal
): Promise<ScheduleResult | 'signed-out'> {
  const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const query = new URLSearchParams({ time_zone: timeZone })
  return withSessionCookieLock(async (lockSignal) => {
    if (revision !== webSessionRevision()) return { kind: 'error' }
    const response = await fetch(apiUrl(`/students/me/next-scheduled-session?${query}`), {
      credentials: 'include',
      cache: 'no-store',
      signal: AbortSignal.any([signal, lockSignal, AbortSignal.timeout(6000)])
    })
    if (!response.ok) {
      await response.body?.cancel()
      return response.status === 401 ? 'signed-out' : { kind: 'error' }
    }
    const body: unknown = await response.json()
    if (typeof body !== 'object' || body === null) return { kind: 'error' }
    const { session, open_sessions } = body as Record<string, unknown>
    const openSessions = open_sessions === undefined ? [] : open_sessions
    if (
      (session !== null && !isScheduledClass(session)) ||
      !Array.isArray(openSessions) ||
      !openSessions.every(isScheduledClass)
    )
      return { kind: 'error' }
    return { kind: 'ready', session, openSessions, requiresSelection: open_sessions !== undefined }
  }, signal)
}

const refreshIntervalMs = 15_000

export function useStudentSchedule(): { schedule: ScheduleResult; retry: () => void } {
  const [retryCount, setRetryCount] = useState(0)
  const [schedule, setSchedule] = useState<ScheduleResult>({ kind: 'loading' })
  const sessionVersion = useSessionStore((state) => state.sessionVersion)
  const email = useSessionStore((state) => state.email)

  useEffect(() => {
    if (email === null) return
    const controller = new AbortController()
    const { signal } = controller
    const revision = webSessionRevision()
    let loading = false
    const isCurrent = (): boolean => {
      const session = useSessionStore.getState()
      return (
        !signal.aborted &&
        session.isReady &&
        !session.isLoggingOut &&
        session.email === email &&
        session.sessionVersion === sessionVersion &&
        webSessionRevision() === revision
      )
    }

    async function read(): Promise<void> {
      if (loading || !isCurrent()) return
      loading = true
      try {
        let result = await readSchedule(revision, signal)
        if (!isCurrent()) return
        if (result === 'signed-out') {
          const verified = await rehydrateWebSession()
          if (!isCurrent()) return
          if (verified !== 'current') {
            setSchedule({ kind: 'error' })
            return
          }
          result = await readSchedule(revision, signal)
          if (!isCurrent()) return
        }
        if (result === 'signed-out') useSessionStore.getState().clearSession()
        else setSchedule(result)
      } catch {
        if (isCurrent()) setSchedule({ kind: 'error' })
      } finally {
        loading = false
      }
    }

    const readWhenVisible = (): void => {
      if (document.visibilityState === 'visible') void read()
    }
    void read()
    window.addEventListener('focus', readWhenVisible)
    document.addEventListener('visibilitychange', readWhenVisible)
    const timer = window.setInterval(readWhenVisible, refreshIntervalMs)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', readWhenVisible)
      document.removeEventListener('visibilitychange', readWhenVisible)
    }
  }, [email, retryCount, sessionVersion])

  function retry(): void {
    setSchedule({ kind: 'loading' })
    setRetryCount((count) => count + 1)
  }

  return { schedule, retry }
}
