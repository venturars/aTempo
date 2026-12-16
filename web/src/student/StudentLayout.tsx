import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { LanguagePicker } from '../lang/LanguagePicker'
import { useText } from '../lang/useText'
import { RequireStudent } from '../session/RequireStudent'
import { ThemeToggle } from '../shared/ThemeToggle'
import { applyTheme, readTheme, useSessionStore, type ThemeName } from '../session/sessionStore'
import { useFlashStore } from './flashStore'
import { flowTopBelowHeader } from './flowLayout'
import { useCurrentStudent } from './studentAccounts'
import { messageText } from './studentMessage'
import { Alert, Button } from 'atempo-ui'

function initials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => part !== '')
  const first = parts[0]?.charAt(0) ?? ''
  const last = parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? '') : ''
  return (first + last).toUpperCase()
}

// La cabecera y el contenido comparten el mismo ancho, para que el borde izquierdo coincida.
const pageWidth = 'mx-auto w-full max-w-3xl px-4 sm:px-6'

export function StudentLayout({
  children,
  place = 'start'
}: {
  children: React.ReactNode
  place?: 'center' | 'start'
}): React.JSX.Element {
  const t = useText()
  const student = useCurrentStudent()
  const demoStudent = useSessionStore((state) => state.demoStudent)
  const endStudentSession = useSessionStore((state) => state.endStudentSession)
  const isLoggingOut = useSessionStore((state) => state.isLoggingOut)
  const logoutError = useSessionStore((state) => state.logoutError)
  const navigate = useNavigate()
  const [theme, setTheme] = useState<ThemeName>(readTheme)
  const accountMenu = useRef<HTMLDetailsElement>(null)
  useCloseOnOutsideClick(accountMenu)

  function onTheme(): void {
    const next = theme === 'atempo-claro' ? 'atempo-oscuro' : 'atempo-claro'
    applyTheme(next)
    setTheme(next)
  }

  async function onSignOut(): Promise<void> {
    accountMenu.current?.removeAttribute('open')
    if (!(await endStudentSession())) return
    void navigate({ to: '/' })
  }

  return (
    <RequireStudent>
      <div className="flex min-h-screen flex-col">
        <header className="sticky top-0 z-20 border-b border-hairline bg-base-200/85 backdrop-blur">
          <div className={`${pageWidth} flex h-16 items-stretch gap-2 sm:gap-8`}>
            <Link
              className="flex items-center text-xl font-semibold tracking-tight"
              to="/student/dashboard"
            >
              aTempo
            </Link>
            {demoStudent ? (
              <nav className="flex items-stretch sm:-mx-3.5" aria-label={t('account.mainNav')}>
                <Link className="nav-link" to="/student/notice">
                  {t('account.notice')}
                </Link>
                <Link className="nav-link" to="/student/history">
                  {t('account.history')}
                </Link>
              </nav>
            ) : null}
            <div className="ml-auto flex items-center sm:pr-2">
              <ThemeToggle
                dark={theme === 'atempo-oscuro'}
                label={t('app.darkTheme')}
                onToggle={onTheme}
              />
            </div>
            <details ref={accountMenu} className="dropdown dropdown-end flex items-center">
              <summary
                className="avatar avatar-placeholder cursor-pointer rounded-full transition-shadow hover:ring-4 hover:ring-base-content/8"
                aria-label={t('account.menu')}
              >
                <div className={`w-9 rounded-full sm:w-10 ${avatarToneFor(student.name)}`}>
                  <span className="text-sm font-semibold">{initials(student.name)}</span>
                </div>
              </summary>
              <ul className="dropdown-content menu rounded-box top-full z-10 mt-1 w-72 bg-base-100 p-2 shadow-lg">
                <li className="menu-title">{t('language.title')}</li>
                <li className="mb-1 px-2 pb-2">
                  <LanguagePicker size="xs" />
                </li>
                <li>
                  <button type="button" disabled={isLoggingOut} onClick={() => void onSignOut()}>
                    {isLoggingOut ? t('common.signingOut') : t('common.signOut')}
                  </button>
                </li>
              </ul>
            </details>
          </div>
        </header>
        {logoutError !== '' ? (
          <div className={`${pageWidth} mt-4`}>
            <Alert as="p" variant="soft" tone="error" role="alert">
              {t(logoutError)}
            </Alert>
          </div>
        ) : null}
        <main
          className={
            place === 'center'
              ? `${pageWidth} page-enter flex flex-1 flex-col items-center py-10 [justify-content:safe_center] ${flowTopBelowHeader}`
              : `${pageWidth} page-enter flex flex-1 flex-col gap-5 py-8 sm:py-10`
          }
        >
          {children}
        </main>
        <FlashToast />
      </div>
    </RequireStudent>
  )
}

// El menú de la cuenta es un <details>: se abre y se cierra al pulsar, también en Safari.
// Además se cierra al pulsar fuera o con Escape.
function useCloseOnOutsideClick(menu: React.RefObject<HTMLDetailsElement | null>): void {
  useEffect(() => {
    function closeIfOutside(event: PointerEvent): void {
      if (menu.current?.open && !menu.current.contains(event.target as Node)) {
        menu.current.removeAttribute('open')
      }
    }
    function closeOnEscape(event: KeyboardEvent): void {
      if (event.key === 'Escape' && menu.current?.open) {
        menu.current.removeAttribute('open')
        menu.current.querySelector('summary')?.focus()
      }
    }
    document.addEventListener('pointerdown', closeIfOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeIfOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [menu])
}

const avatarTones = [
  'avatar-tone-primary',
  'avatar-tone-success',
  'avatar-tone-info',
  'avatar-tone-warning',
  'avatar-tone-secondary',
  'avatar-tone-error'
]

// El mismo nombre siempre da el mismo tono.
function avatarToneFor(name: string): string {
  const total = [...name].reduce((sum, letter) => sum + letter.charCodeAt(0), 0)
  return avatarTones[total % avatarTones.length] ?? avatarTones[0]
}

const flashSeconds = 4

function FlashToast(): React.JSX.Element | null {
  const t = useText()
  const message = useFlashStore((state) => state.message)
  const clearFlash = useFlashStore((state) => state.clearFlash)

  useEffect(() => {
    if (message === null) return
    const timer = window.setTimeout(clearFlash, flashSeconds * 1000)
    return () => window.clearTimeout(timer)
  }, [message, clearFlash])

  if (message === null) return null

  return (
    <div className="toast toast-center toast-bottom z-30">
      <div key={`${message.key} ${message.time ?? ''}`} className="toast-message" role="status">
        <span className="toast-message-icon" aria-hidden="true">
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </span>
        <span className="toast-message-text">{messageText(message)}</span>
        <Button
          variant="ghost"
          size="xs"
          shape="square"
          type="button"
          aria-label={t('common.close')}
          onClick={clearFlash}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </Button>
      </div>
    </div>
  )
}
