import { useEffect, useState } from 'react'
import { Link, Outlet, useNavigate } from '@tanstack/react-router'
import { applyTheme, readTheme, useSessionStore } from '../session/sessionStore'
import { useLanguageStore } from '../lang/languageStore'
import { spanishText } from '../lang/useText'
import { ThemeToggle } from '../shared/ThemeToggle'
import { AdminEntry } from './AdminEntry'
import { useAdminStore } from './adminStore'

const pageWidth = 'mx-auto w-full max-w-5xl px-4 sm:px-6'

export function AdminLayout(): React.JSX.Element {
  const organization = useAdminStore((state) => state.organization)
  const people = useAdminStore((state) => state.people)
  const currentPersonId = useAdminStore((state) => state.currentPersonId)
  const loadState = useAdminStore((state) => state.loadState)
  const clearAdmin = useAdminStore((state) => state.clear)
  const profile = useSessionStore((state) => state.profile)
  const endStudentSession = useSessionStore((state) => state.endStudentSession)
  const isLoggingOut = useSessionStore((state) => state.isLoggingOut)
  const t = spanishText
  const logoutError = useSessionStore((state) => state.logoutError)
  const navigate = useNavigate()
  const [theme, setTheme] = useState(readTheme)
  const currentPerson = people.find((person) => person.id === currentPersonId)

  useEffect(() => {
    document.documentElement.lang = 'es'
    return () => {
      document.documentElement.lang = useLanguageStore.getState().lang
    }
  }, [])

  useEffect(() => {
    if (profile === 'admin' && loadState === 'idle') {
      void useAdminStore.getState().load()
    }
    // La cookie ya no vale: se olvida la sesión web y se vuelve al login de la administración.
    if (loadState === 'signed-out') {
      useSessionStore.setState({ email: null, profile: null })
      clearAdmin()
    }
  }, [clearAdmin, loadState, profile])

  function onTheme(): void {
    const next = theme === 'atempo-claro' ? 'atempo-oscuro' : 'atempo-claro'
    applyTheme(next)
    setTheme(next)
  }

  async function onExit(): Promise<void> {
    if (!(await endStudentSession())) return
    clearAdmin()
    void navigate({ to: '/admin' })
  }

  if (profile === 'admin' && loadState === 'without-organization') {
    return (
      <AdminNotice
        message="Tu cuenta todavía no tiene una organización en aTempo."
        isLoggingOut={isLoggingOut}
        logoutError={logoutError}
        onExit={() => void onExit()}
      />
    )
  }

  if (profile === 'admin' && loadState === 'unavailable') {
    return (
      <AdminNotice
        message="No se ha podido conectar con aTempo. Prueba otra vez."
        isLoggingOut={isLoggingOut}
        logoutError={logoutError}
        onExit={() => void onExit()}
        onRetry={() => void useAdminStore.getState().load()}
      />
    )
  }

  if (
    profile === 'admin' &&
    (loadState === 'idle' || loadState === 'loading' || loadState === 'signed-out')
  ) {
    return (
      <main className="flex min-h-screen items-center justify-center" role="status">
        <span className="loading loading-spinner loading-lg" aria-label="Abriendo administración" />
      </main>
    )
  }

  if (
    profile !== 'admin' ||
    !currentPerson?.roles.includes('admin') ||
    currentPerson.organizationId !== organization.id ||
    currentPerson.state !== 'active'
  ) {
    return <AdminEntry dark={theme === 'atempo-oscuro'} onTheme={onTheme} />
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 border-b border-hairline bg-base-200/85 backdrop-blur">
        <div className={`${pageWidth} flex min-h-16 items-center gap-4 py-3 sm:gap-8`}>
          <Link to="/admin" className="text-xl font-semibold">
            aTempo
          </Link>
          <span className="hidden text-sm text-base-content/60 sm:block">{organization.name}</span>
          <div className="ml-auto flex items-center gap-4">
            <ThemeToggle
              dark={theme === 'atempo-oscuro'}
              label={t('app.darkTheme')}
              onToggle={onTheme}
            />
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              disabled={isLoggingOut}
              onClick={() => void onExit()}
            >
              {isLoggingOut ? 'Cerrando sesión…' : 'Cerrar sesión'}
            </button>
          </div>
        </div>
        {logoutError !== '' ? (
          <p className={`${pageWidth} alert alert-soft alert-error`} role="alert">
            {t(logoutError)}
          </p>
        ) : null}
        <nav
          className={`${pageWidth} flex h-12 items-stretch gap-1 sm:gap-4`}
          aria-label="Administración"
        >
          <Link to="/admin" activeOptions={{ exact: true }} className="nav-link">
            Inicio
          </Link>
          <Link to="/admin/people" className="nav-link">
            Personas
          </Link>
          <Link to="/admin/courses" className="nav-link">
            Cursos
          </Link>
          {currentPerson.roles.includes('teacher') ? (
            <Link to="/admin/my-classes" className="nav-link">
              Mis clases
            </Link>
          ) : null}
        </nav>
      </header>
      <main className={`${pageWidth} page-enter flex min-w-0 flex-1 flex-col gap-8 py-8 sm:py-10`}>
        <Outlet />
      </main>
    </div>
  )
}

function AdminNotice({
  message,
  isLoggingOut,
  logoutError,
  onExit,
  onRetry
}: {
  message: string
  isLoggingOut: boolean
  logoutError: string
  onExit: () => void
  onRetry?: () => void
}): React.JSX.Element {
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-12">
      <section className="page-enter panel-card flex w-full max-w-md flex-col gap-6 rounded-box p-6 sm:p-10">
        <p className="text-lg font-semibold">aTempo</p>
        <p role="status">{message}</p>
        {logoutError !== '' ? (
          <p className="alert alert-soft alert-error" role="alert">
            {logoutError}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          {onRetry ? (
            <button className="btn btn-primary" type="button" onClick={onRetry}>
              Reintentar
            </button>
          ) : null}
          <button className="btn btn-ghost" type="button" disabled={isLoggingOut} onClick={onExit}>
            {isLoggingOut ? 'Cerrando sesión…' : 'Cerrar sesión'}
          </button>
        </div>
      </section>
    </main>
  )
}
