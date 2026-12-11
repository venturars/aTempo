import { useCallback, useEffect } from 'react'
import { createRootRoute, Outlet, useNavigate, useRouter, useRouterState } from '@tanstack/react-router'
import { useText } from '../lang/useText'
import { LoginScreen } from '../login/LoginScreen'
import { subscribeToSessionChanges, useSessionStore } from '../session/sessionStore'
import { finishCheckIn, hasPendingCheckIn } from '../student/checkIn/pendingCheckIn'
import { useStudentAccountsStore } from '../student/studentAccounts'

export const Route = createRootRoute({
  component: RootLayout,
  notFoundComponent: LoginScreen
})

// Restaura la cookie antes de montar pantallas privadas y mantiene cada perfil en su área.
function RootLayout(): React.JSX.Element {
  const t = useText()
  const isReady = useSessionStore((state) => state.isReady)
  const sessionRestoreFailed = useSessionStore((state) => state.sessionRestoreFailed)
  const profile = useSessionStore((state) => state.profile)
  const email = useSessionStore((state) => state.email)
  const revalidateSession = useSessionStore((state) => state.revalidateSession)
  const canOpenStudentPortal = useStudentAccountsStore(
    (state) =>
      email !== null &&
      (state.historyLoadStatus === 'readError' || state.findByEmail(email) !== undefined)
  )
  const pathname = useRouterState({
    select: (state) => state.location.pathname
  })
  const navigate = useNavigate()
  const router = useRouter()

  const restoreSession = useCallback(
    (invalidate = false): void => {
      const currentPath = router.state.location.pathname
      const checkIn = currentPath === '/student/check-in' || currentPath === '/student/check-in/'
      void revalidateSession(invalidate, { checkIn })
    },
    [revalidateSession, router]
  )

  useEffect(() => {
    const unsubscribe = subscribeToSessionChanges(() => restoreSession(true))
    function onFocus(): void {
      const { profile, checkInUnavailable, sessionRestoreFailed } = useSessionStore.getState()
      if (profile !== null || checkInUnavailable || sessionRestoreFailed) restoreSession()
    }

    window.addEventListener('focus', onFocus)
    restoreSession()
    return () => {
      unsubscribe()
      window.removeEventListener('focus', onFocus)
    }
  }, [restoreSession])

  useEffect(() => {
    const studentCheckIn = /^\/student\/(check-in|scan)\/?$/.test(pathname)
    if (!studentCheckIn) finishCheckIn()
  }, [pathname])

  useEffect(() => {
    if (!isReady || profile === null) return
    if (profile === 'admin' && (pathname === '/' || pathname.startsWith('/student/'))) {
      void navigate({ to: '/admin', replace: true })
    } else if (profile === 'student' && pathname.startsWith('/admin')) {
      void navigate({ to: '/student/dashboard', replace: true })
    } else if (
      profile === 'student' &&
      canOpenStudentPortal &&
      pathname === '/' &&
      !hasPendingCheckIn()
    ) {
      void navigate({ to: '/student/dashboard', replace: true })
    }
  }, [canOpenStudentPortal, isReady, navigate, pathname, profile])

  if (!isReady) {
    return (
      <main className="flex min-h-screen items-center justify-center" role="status">
        <span
          className="loading loading-spinner loading-lg"
          aria-label={t('app.checkingSession')}
        />
      </main>
    )
  }

  return (
    <>
      {sessionRestoreFailed ? (
        <div className="mx-auto flex max-w-lg flex-wrap items-center gap-3 p-4">
          <p className="alert alert-soft alert-error min-w-0 flex-1" role="alert">
            {t('app.sessionRestoreFailed')}
          </p>
          <button className="btn btn-ghost" type="button" onClick={() => restoreSession()}>
            {t('app.retrySession')}
          </button>
        </div>
      ) : null}
      <Outlet />
    </>
  )
}
