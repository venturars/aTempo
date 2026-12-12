import { useCallback, useEffect } from 'react'
import {
  createRootRoute,
  Outlet,
  useNavigate,
  useRouter,
  useRouterState
} from '@tanstack/react-router'
import { subscribeToWebSessionChanges } from '../auth/webSession'
import { useText } from '../lang/useText'
import { LoginScreen } from '../login/LoginScreen'
import {
  invalidateWebSession,
  rehydrateWebSession,
  useSessionStore,
  verifyRestoredWebSession
} from '../session/sessionStore'
import { discardCheckInOutside, hasPendingCheckIn } from '../student/checkIn/pendingCheckIn'
import { useStudentAttendancesStore } from '../student/history/studentAttendancesStore'

export const Route = createRootRoute({
  component: RootLayout,
  notFoundComponent: LoginScreen
})

function isCheckInPath(pathname: string): boolean {
  return pathname === '/student/check-in' || pathname === '/student/check-in/'
}

// Restaura la cookie antes de montar pantallas privadas y mantiene cada perfil en su área.
function RootLayout(): React.JSX.Element {
  const t = useText()
  const isReady = useSessionStore((state) => state.isReady)
  const verificationFailed = useSessionStore((state) => state.requiredVerification?.failed)
  const profile = useSessionStore((state) => state.profile)
  const pathname = useRouterState({
    select: (state) => state.location.pathname
  })
  const navigate = useNavigate()
  const router = useRouter()
  const restoreSession = useCallback((): void => {
    void rehydrateWebSession({ checkIn: isCheckInPath(router.state.location.pathname) })
  }, [router])

  useEffect(() => {
    const unsubscribe = subscribeToWebSessionChanges(() => {
      invalidateWebSession({
        checkIn: isCheckInPath(router.state.location.pathname),
        refresh: false
      })
    })
    const unsubscribeHistory = router.history.subscribe(({ location }) => {
      discardCheckInOutside(location.pathname)
      const entryKey =
        location.pathname === '/student/registered' ? (location.state.__TSR_key ?? null) : null
      useStudentAttendancesStore.getState().trackConfirmationEntry(entryKey)
    })
    const revalidate = (): void => {
      const { profile, checkInUnavailable, requiredVerification } = useSessionStore.getState()
      if (
        document.visibilityState === 'visible' &&
        (profile !== null || checkInUnavailable || requiredVerification !== null)
      ) {
        if (requiredVerification?.reason === 'identity-mismatch') void rehydrateWebSession()
        else restoreSession()
      }
    }
    const onPageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) {
        verifyRestoredWebSession({ checkIn: isCheckInPath(router.state.location.pathname) })
      }
    }
    window.addEventListener('focus', revalidate)
    window.addEventListener('pageshow', onPageShow)
    document.addEventListener('visibilitychange', revalidate)
    restoreSession()
    return () => {
      unsubscribe()
      unsubscribeHistory()
      window.removeEventListener('focus', revalidate)
      window.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('visibilitychange', revalidate)
    }
  }, [restoreSession, router])

  useEffect(() => {
    if (!isReady || profile === null) return
    if (profile === 'admin' && (pathname === '/' || pathname.startsWith('/student/'))) {
      void navigate({ to: '/admin', replace: true })
    } else if (profile === 'student' && pathname.startsWith('/admin')) {
      void navigate({ to: '/student/dashboard', replace: true })
    } else if (profile === 'student' && pathname === '/' && !hasPendingCheckIn()) {
      void navigate({ to: '/student/dashboard', replace: true })
    }
  }, [isReady, navigate, pathname, profile])

  if (!isReady) {
    if (verificationFailed) {
      return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-4">
          <p className="alert alert-soft alert-error max-w-sm" role="alert">
            {t('app.sessionRestoreFailed')}
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              if (useSessionStore.getState().requiredVerification?.reason === 'identity-mismatch') {
                void rehydrateWebSession()
              } else restoreSession()
            }}
          >
            {t('app.retrySession')}
          </button>
        </main>
      )
    }
    return (
      <main className="flex min-h-screen items-center justify-center" role="status">
        <span
          className="loading loading-spinner loading-lg"
          aria-label={t('app.checkingSession')}
        />
      </main>
    )
  }

  return <Outlet />
}
