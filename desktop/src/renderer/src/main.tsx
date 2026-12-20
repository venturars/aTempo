import './styles/app.css'

import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Button } from 'atempo-ui'
import {
  createHashHistory,
  createRouter,
  RouterProvider,
  useRouterState
} from '@tanstack/react-router'
import { useAdminStore } from '@web/admin/adminStore'
import { configureApiBaseUrl } from '@web/shared/apiUrl'
import { routeTree } from './routeTree.gen'
import { explicitlyUsesMockTransport, usesHttpTransport } from './api/transportMode'
import { useText } from './lang/useText'
import { startAuthenticatedSession } from './login/authenticatedSession'
import { AuthInvitationScreen } from './login/AuthInvitationScreen'
import type { AuthUser, InvitationPrompt } from '../../preload/auth'
import { useCourseStatsStore } from './panel/courseStatsStore'
import { usePanelStore } from './panel/panelStore'
import { dashboardPathForProfile, useSessionStore } from './session/sessionStore'
import { applySavedTheme } from './theme'

configureApiBaseUrl(import.meta.env.VITE_API_BASE_URL)
applySavedTheme()

const router = createRouter({ routeTree, history: createHashHistory(), caseSensitive: true })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

// Pantallas con su propio «Cerrar sesión».
const ownLogout = ['/teacher/panel', '/student/dashboard']

useSessionStore.subscribe((session, previous) => {
  // Cualquier cambio de sesión descarta Hoy, también desde Administración.
  if (session.sessionVersion !== previous.sessionVersion) {
    usePanelStore.getState().resetToday()
    useCourseStatsStore.getState().reset()
  }
  if (
    previous.canOpenAdministration &&
    (!session.canOpenAdministration || session.sessionVersion !== previous.sessionVersion)
  ) {
    useAdminStore.getState().clear()
  }
})

useAdminStore.subscribe((administration) => {
  const session = useSessionStore.getState()
  if (!session.canOpenAdministration) return
  if (administration.loadState === 'signed-out') {
    session.clearSession()
    void router.navigate({ to: '/', replace: true })
  } else if (administration.loadState === 'permission-lost') {
    session.revokeAdministration()
    void router.navigate({
      to: session.profile === 'teacher' ? '/teacher/panel' : '/',
      replace: true
    })
  }
})

export function AuthSessionBootstrap(): React.JSX.Element {
  const t = useText()
  const authConfigured = useSessionStore((state) => state.authConfigured)
  const [checkingAuth, setCheckingAuth] = useState(true)
  const [invitation, setInvitation] = useState<InvitationPrompt | null>(null)
  const [checkingInvitation, setCheckingInvitation] = useState(() => Boolean(window.api.invitation))
  const invitationRef = useRef<InvitationPrompt | null>(null)
  const profile = useSessionStore((state) => state.profile)
  const pathname = useRouterState({ router, select: (state) => state.location.pathname })

  const isAdministration = pathname === '/admin' || pathname.startsWith('/admin/')
  const isOrganization = pathname === '/organization/dashboard'
  const isConnectedTeacherPanel = pathname === '/teacher/panel' && usesHttpTransport()

  useEffect(() => {
    if (!checkingAuth && isConnectedTeacherPanel && profile !== 'teacher') {
      void router.navigate({
        to: profile === null ? '/' : dashboardPathForProfile(profile),
        replace: true
      })
    }
  }, [checkingAuth, isConnectedTeacherPanel, profile])

  useEffect(() => {
    const bridge = window.api.invitation
    if (!bridge) return
    let active = true
    let opened = false
    const stop = bridge.onOpen((prompt) => {
      opened = true
      invitationRef.current = prompt
      setInvitation(prompt)
    })
    void bridge
      .current()
      .then((prompt) => {
        if (!active || opened) return
        invitationRef.current = prompt
        setInvitation(prompt)
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setCheckingInvitation(false)
      })
    return () => {
      active = false
      stop()
    }
  }, [])

  useEffect(() => {
    let active = true
    const { sessionVersion } = useSessionStore.getState()
    const isConfigured = explicitlyUsesMockTransport()
      ? Promise.resolve(false)
      : Promise.resolve().then(() => window.api.auth.isConfigured())
    void isConfigured
      .then(async (isConfigured) => {
        if (!active) return
        useSessionStore.getState().setAuthConfigured(isConfigured || usesHttpTransport())
        if (!isConfigured) return
        const user = await window.api.auth.me()
        // A pending restore must not clear a session created by a newer login.
        const session = useSessionStore.getState()
        if (!active || session.profile !== null || session.sessionVersion !== sessionVersion) return
        if (user === null) {
          useSessionStore.getState().clearSession()
          await router.navigate({ to: '/' })
          return
        }
        const restoredProfile = startAuthenticatedSession(user)
        if (restoredProfile === null) {
          useSessionStore.getState().endSession()
          await router.navigate({ to: '/' })
          return
        }
        if (router.state.location.pathname === '/') {
          await router.navigate({ to: dashboardPathForProfile(restoredProfile) })
        }
      })
      .catch(() => {
        const session = useSessionStore.getState()
        if (active && session.profile === null && session.sessionVersion === sessionVersion) {
          session.clearSession()
          void router.navigate({ to: '/' })
        }
      })
      .finally(() => {
        if (active) setCheckingAuth(false)
      })
    return () => {
      active = false
    }
  }, [])

  function logOut(): void {
    useSessionStore.getState().endSession()
    void router.navigate({ to: '/', replace: true })
  }

  function closeInvitation(id: number): void {
    if (invitationRef.current?.id !== id) return
    invitationRef.current = null
    setInvitation(null)
    void window.api.invitation.dismiss(id).catch(() => undefined)
  }

  function acceptInvitation(id: number, user: AuthUser): boolean {
    if (invitationRef.current?.id !== id) return false
    const acceptedProfile = startAuthenticatedSession(user)
    if (acceptedProfile === null) return false
    void router.navigate({ to: dashboardPathForProfile(acceptedProfile), replace: true })
    closeInvitation(id)
    return true
  }

  if (checkingInvitation) return <></>
  if (invitation !== null) {
    return (
      <AuthInvitationScreen
        key={invitation.id}
        invitation={invitation}
        onClose={() => closeInvitation(invitation.id)}
        onAccepted={(user) => acceptInvitation(invitation.id, user)}
      />
    )
  }

  return (
    <>
      {(checkingAuth && (isAdministration || isOrganization)) ||
      (isConnectedTeacherPanel && profile !== 'teacher') ? null : (
        <RouterProvider router={router} />
      )}
      {authConfigured && profile !== null && !isAdministration && !ownLogout.includes(pathname) ? (
        <Button variant="ghost" className="fixed right-4 top-4 z-50" type="button" onClick={logOut}>
          {t('common.logOut')}
        </Button>
      ) : null}
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthSessionBootstrap />
  </StrictMode>
)
