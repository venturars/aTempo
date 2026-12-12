import { useEffect } from 'react'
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
import { hasPendingCheckIn } from '../student/checkIn/pendingCheckIn'
import { useStudentAttendancesStore } from '../student/history/studentAttendancesStore'

export const Route = createRootRoute({
  component: RootLayout,
  notFoundComponent: LoginScreen
})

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
  useEffect(() => {
    const unsubscribe = subscribeToWebSessionChanges(invalidateWebSession)
    const unsubscribeHistory = router.history.subscribe(({ location }) => {
      const entryKey =
        location.pathname === '/student/registered' ? (location.state.__TSR_key ?? null) : null
      useStudentAttendancesStore.getState().trackConfirmationEntry(entryKey)
    })
    const revalidate = (): void => {
      if (document.visibilityState === 'visible') void rehydrateWebSession()
    }
    const onPageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) verifyRestoredWebSession()
    }
    window.addEventListener('focus', revalidate)
    window.addEventListener('pageshow', onPageShow)
    document.addEventListener('visibilitychange', revalidate)
    void rehydrateWebSession()
    return () => {
      unsubscribe()
      unsubscribeHistory()
      window.removeEventListener('focus', revalidate)
      window.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('visibilitychange', revalidate)
    }
  }, [router])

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
            {t('app.sessionCheckFailed')}
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void rehydrateWebSession()}
          >
            {t('app.retrySessionCheck')}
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
