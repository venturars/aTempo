import { useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSessionStore } from '../session/sessionStore'
import { getOrganizationDashboard } from './organizationDashboardApi'
import type { OrganizationDashboard } from './organizationExample'

export type OrganizationDashboardState =
  | { kind: 'loading' }
  | { kind: 'ready'; dashboard: OrganizationDashboard }
  | { kind: 'forbidden' }
  | { kind: 'error' }

const loadingState: OrganizationDashboardState = { kind: 'loading' }

export function useOrganizationDashboard(): {
  state: OrganizationDashboardState
  retry: () => void
} {
  const navigate = useNavigate()
  const sessionVersion = useSessionStore((session) => session.sessionVersion)
  const email = useSessionStore((session) => session.email)
  const request = useRef<AbortController | null>(null)
  const account = `${sessionVersion}:${email ?? ''}`
  const [loaded, setLoaded] = useState<{
    account: string
    state: OrganizationDashboardState
  }>({ account, state: { kind: 'loading' } })
  const state = loaded.account === account ? loaded.state : loadingState

  const load = useCallback(() => {
    request.current?.abort()
    const pending = new AbortController()
    request.current = pending
    void getOrganizationDashboard().then((result) => {
      const currentSession = useSessionStore.getState()
      if (pending.signal.aborted || currentSession.sessionVersion !== sessionVersion) return
      if (result.kind === 'signed-out') {
        currentSession.clearSession()
        void navigate({ to: '/', replace: true })
        return
      }
      setLoaded({ account, state: result })
    })
  }, [account, navigate, sessionVersion])

  useEffect(() => {
    load()
    return () => request.current?.abort()
  }, [load])

  function retry(): void {
    setLoaded({ account, state: loadingState })
    load()
  }

  return { state, retry }
}
