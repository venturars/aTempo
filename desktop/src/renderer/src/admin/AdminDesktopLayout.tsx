import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { Button, buttonClassName, Spinner } from 'atempo-ui'
import { Link, Navigate, Outlet, useNavigate } from '@tanstack/react-router'
import { setAdminApi, useAdminStore } from '@web/admin/adminStore'
import { adminText, AdminLocaleProvider, type AdminTextKey } from '@web/admin/adminText'
import { ThemeToggle } from '@web/shared/ThemeToggle'
import { usesHttpTransport } from '../api/transportMode'
import { LanguagePicker } from '../lang/LanguagePicker'
import { useLanguageStore } from '../lang/languageStore'
import { useText } from '../lang/useText'
import { useSessionStore } from '../session/sessionStore'
import { saveTheme } from '../theme'
import { demoAdminApi } from './demoAdminApi'
import { routerAdminApi } from './routerAdminApi'

const pageWidth = 'mx-auto w-full max-w-5xl px-4 sm:px-6'

function currentTheme(): string {
  return document.documentElement.getAttribute('data-theme') ?? 'atempo-oscuro'
}

// La misma cabecera que AdminLayout de la web, con la sesión de Electron en lugar de las cookies.
export function AdminDesktopLayout(): React.JSX.Element {
  const profile = useSessionStore((state) => state.profile)
  const canOpenAdministration = useSessionStore((state) => state.canOpenAdministration)
  const endSession = useSessionStore((state) => state.endSession)
  const organization = useAdminStore((state) => state.organization)
  const people = useAdminStore((state) => state.people)
  const currentPersonId = useAdminStore((state) => state.currentPersonId)
  const loadState = useAdminStore((state) => state.loadState)
  const navigate = useNavigate()
  const [theme, setTheme] = useState(currentTheme)
  const currentPerson = people.find((person) => person.id === currentPersonId)
  const lang = useLanguageStore((state) => state.lang)
  const region = useLanguageStore((state) => state.region)
  const locale = useMemo(() => ({ lang, region }), [lang, region])
  const t = (key: AdminTextKey): string => adminText(locale, key)
  const desktopText = useText()
  const backToToday =
    profile === 'teacher' ? (
      <Link to="/teacher/panel" className={buttonClassName({ variant: 'ghost', size: 'sm' })}>
        {desktopText('panel.account.backToToday')}
      </Link>
    ) : null
  const overviewLink = usesHttpTransport() ? (
    <Link
      to="/organization/dashboard"
      className={buttonClassName({ variant: 'ghost', size: 'sm' })}
    >
      {desktopText('organization.summary')}
    </Link>
  ) : null

  useEffect(() => {
    if (canOpenAdministration && loadState === 'idle') {
      setAdminApi(usesHttpTransport() ? routerAdminApi : demoAdminApi)
      void useAdminStore.getState().load()
    }
  }, [canOpenAdministration, loadState])

  // Antes de pintar: al volver a entrar, las fichas guardadas no se ven sin comprobar el acceso.
  useLayoutEffect(() => {
    if (usesHttpTransport()) void useAdminStore.getState().recheckAccess()
  }, [])

  if (!canOpenAdministration) {
    return <Navigate to={profile === 'teacher' ? '/teacher/panel' : '/'} replace />
  }

  if (loadState === 'unavailable' || loadState === 'without-organization') {
    const unavailable = loadState === 'unavailable'
    return (
      <main className="flex min-h-screen items-center justify-center px-4 py-12">
        <section className="page-enter panel-card flex w-full max-w-md flex-col gap-6 rounded-box p-6 sm:p-10">
          <p className="text-lg font-semibold">aTempo</p>
          <p role="alert">{t(unavailable ? 'errors.connection' : 'layout.noOrganization')}</p>
          <div className="flex flex-wrap gap-3">
            {unavailable ? (
              <Button
                tone="primary"
                type="button"
                onClick={() => void useAdminStore.getState().load()}
              >
                {t('layout.retry')}
              </Button>
            ) : null}
            {backToToday}
            <Button variant="ghost" type="button" onClick={onExit}>
              {t('layout.logOut')}
            </Button>
          </div>
        </section>
      </main>
    )
  }

  if (loadState !== 'ready' || currentPerson === undefined) {
    return (
      <main className="flex min-h-screen items-center justify-center" role="status">
        <Spinner size="lg" label={t('layout.opening')} />
      </main>
    )
  }

  function onTheme(): void {
    const next = theme === 'atempo-claro' ? 'atempo-oscuro' : 'atempo-claro'
    document.documentElement.setAttribute('data-theme', next)
    saveTheme(next)
    setTheme(next)
  }

  function onExit(): void {
    endSession()
    void navigate({ to: '/', replace: true })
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
              {overviewLink}
              {backToToday}
              <ThemeToggle
                dark={theme === 'atempo-oscuro'}
                label={t('layout.darkTheme')}
                onToggle={onTheme}
              />
              <Button variant="ghost" size="sm" type="button" onClick={onExit}>
                {t('layout.logOut')}
              </Button>
            </div>
          </div>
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
