import { useEffect, useMemo, useState } from 'react'
import { Link, Outlet, useNavigate } from '@tanstack/react-router'
import { applyTheme, readTheme, useSessionStore } from '../session/sessionStore'
import { LanguagePicker } from '../lang/LanguagePicker'
import { useLanguageStore } from '../lang/languageStore'
import type { TextKey } from '../lang/messages'
import { useText } from '../lang/useText'
import { ThemeToggle } from '../shared/ThemeToggle'
import { AdminEntry } from './AdminEntry'
import { adminText, AdminLocaleProvider, useAdminText, type AdminTextKey } from './adminText'
import { useAdminStore } from './adminStore'
import { useSignUpStore } from './signUpStore'
import { Alert, Button, Spinner } from 'atempo-ui'

const pageWidth = 'mx-auto w-full max-w-5xl px-4 sm:px-6'

export function AdminLayout(): React.JSX.Element {
  const organization = useAdminStore((state) => state.organization)
  const people = useAdminStore((state) => state.people)
  const currentPersonId = useAdminStore((state) => state.currentPersonId)
  const loadState = useAdminStore((state) => state.loadState)
  const clearAdmin = useAdminStore((state) => state.clear)
  const hasPendingSignUp = useSignUpStore((state) => state.registration !== null)
  const profile = useSessionStore((state) => state.profile)
  const clearSession = useSessionStore((state) => state.clearSession)
  const endStudentSession = useSessionStore((state) => state.endStudentSession)
  const isLoggingOut = useSessionStore((state) => state.isLoggingOut)
  const text = useText()
  const lang = useLanguageStore((state) => state.lang)
  const region = useLanguageStore((state) => state.region)
  const locale = useMemo(() => ({ lang, region }), [lang, region])
  const t = (key: AdminTextKey): string => adminText(locale, key)
  const logoutError = useSessionStore((state) => state.logoutError)
  const navigate = useNavigate()
  const [theme, setTheme] = useState(readTheme)
  const currentPerson = people.find((person) => person.id === currentPersonId)

  useEffect(() => clearAdmin, [clearAdmin])

  useEffect(() => {
    if (hasPendingSignUp) return
    if (profile === 'admin' && loadState === 'idle') {
      void useAdminStore.getState().load()
    }
    if (loadState === 'signed-out') {
      clearSession()
    }
  }, [clearSession, hasPendingSignUp, loadState, profile])

  function onTheme(): void {
    const next = theme === 'atempo-claro' ? 'atempo-oscuro' : 'atempo-claro'
    applyTheme(next)
    setTheme(next)
  }

  async function onExit(): Promise<void> {
    if (!(await endStudentSession())) return
    void navigate({ to: '/admin' })
  }

  const entry = (
    <AdminLocaleProvider value={locale}>
      <AdminEntry dark={theme === 'atempo-oscuro'} onTheme={onTheme} />
    </AdminLocaleProvider>
  )
  if (hasPendingSignUp) return entry

  if (
    profile === 'admin' &&
    (loadState === 'without-organization' || loadState === 'permission-lost')
  ) {
    return (
      <AdminLocaleProvider value={locale}>
        <AdminNotice
          message="layout.noOrganization"
          isLoggingOut={isLoggingOut}
          logoutError={logoutError}
          onExit={() => void onExit()}
        />
      </AdminLocaleProvider>
    )
  }

  if (profile === 'admin' && loadState === 'unavailable') {
    return (
      <AdminLocaleProvider value={locale}>
        <AdminNotice
          message="errors.connection"
          isLoggingOut={isLoggingOut}
          logoutError={logoutError}
          onExit={() => void onExit()}
          onRetry={() => void useAdminStore.getState().load()}
        />
      </AdminLocaleProvider>
    )
  }

  if (
    profile === 'admin' &&
    (loadState === 'idle' ||
      loadState === 'loading' ||
      loadState === 'checking-access' ||
      loadState === 'signed-out')
  ) {
    return (
      <main className="flex min-h-screen items-center justify-center" role="status">
        <Spinner size="lg" label={t('layout.opening')} />
      </main>
    )
  }

  if (
    profile !== 'admin' ||
    !currentPerson?.roles.includes('admin') ||
    currentPerson.organizationId !== organization.id ||
    currentPerson.state !== 'active'
  ) {
    return entry
  }

  return (
    <AdminLocaleProvider value={locale}>
      <div className="flex min-h-screen flex-col">
        <header className="sticky top-0 z-20 border-b border-hairline bg-base-200/85 backdrop-blur">
          <div
            className={`${pageWidth} flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2 py-3 sm:gap-x-8`}
          >
            <Link to="/admin" className="text-xl font-semibold">
              aTempo
            </Link>
            <span className="hidden text-sm text-base-content/60 sm:block">
              {organization.name}
            </span>
            <div className="order-last w-full sm:order-none sm:ml-auto sm:w-auto">
              <LanguagePicker size="xs" />
            </div>
            <div className="ml-auto flex items-center gap-4 sm:ml-0">
              <ThemeToggle
                dark={theme === 'atempo-oscuro'}
                label={t('layout.darkTheme')}
                onToggle={onTheme}
              />
              <Button
                variant="ghost"
                size="sm"
                type="button"
                disabled={isLoggingOut}
                onClick={() => void onExit()}
              >
                {isLoggingOut ? t('layout.loggingOut') : t('layout.logOut')}
              </Button>
            </div>
          </div>
          {logoutError !== '' ? (
            <Alert as="p" variant="soft" tone="error" className={pageWidth} role="alert">
              {text(logoutError)}
            </Alert>
          ) : null}
          <nav
            className={`${pageWidth} flex h-12 items-stretch gap-1 sm:gap-4`}
            aria-label={t('layout.navigation')}
          >
            <Link to="/admin" activeOptions={{ exact: true }} className="nav-link">
              {t('layout.home')}
            </Link>
            <Link to="/admin/people" className="nav-link">
              {t('layout.people')}
            </Link>
            <Link to="/admin/courses" className="nav-link">
              {t('layout.courses')}
            </Link>
            {currentPerson.roles.includes('teacher') ? (
              <Link to="/admin/my-classes" className="nav-link">
                {t('layout.myClasses')}
              </Link>
            ) : null}
          </nav>
        </header>
        <main
          className={`${pageWidth} page-enter flex min-w-0 flex-1 flex-col gap-8 py-8 sm:py-10`}
        >
          <Outlet />
        </main>
      </div>
    </AdminLocaleProvider>
  )
}

function AdminNotice({
  message,
  isLoggingOut,
  logoutError,
  onExit,
  onRetry
}: {
  message: AdminTextKey
  isLoggingOut: boolean
  logoutError: TextKey | ''
  onExit: () => void
  onRetry?: () => void
}): React.JSX.Element {
  const t = useAdminText()
  const text = useText()
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-12">
      <section className="page-enter panel-card flex w-full max-w-md flex-col gap-6 rounded-box p-6 sm:p-10">
        <p className="text-lg font-semibold">aTempo</p>
        <p role="status">{t(message)}</p>
        {logoutError !== '' ? (
          <Alert as="p" variant="soft" tone="error" role="alert">
            {text(logoutError)}
          </Alert>
        ) : null}
        <div className="flex flex-wrap gap-3">
          {onRetry ? (
            <Button tone="primary" type="button" onClick={onRetry}>
              {t('layout.retry')}
            </Button>
          ) : null}
          <Button variant="ghost" type="button" disabled={isLoggingOut} onClick={onExit}>
            {isLoggingOut ? t('layout.loggingOut') : t('layout.logOut')}
          </Button>
        </div>
      </section>
    </main>
  )
}
