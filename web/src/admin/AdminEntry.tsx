import { useEffect, type FormEvent } from 'react'
import { Alert, Button, PasswordInput, TextLink, textLinkClassName } from 'atempo-ui'
import { Link, useNavigate } from '@tanstack/react-router'
import { LanguagePicker } from '../lang/LanguagePicker'
import { useText } from '../lang/useText'
import { useLoginStore } from '../login/loginStore'
import { useSessionStore } from '../session/sessionStore'
import { ThemeToggle } from '../shared/ThemeToggle'
import { useAdminText } from './adminText'
import { SignUpForm } from './SignUpForm'
import { useSignUpStore } from './signUpStore'

export function AdminEntry({
  dark,
  onTheme
}: {
  dark: boolean
  onTheme: () => void
}): React.JSX.Element {
  const text = useText()
  const t = useAdminText()
  const signingUp = useSignUpStore((state) => state.isOpen)
  const openSignUp = useSignUpStore((state) => state.open)
  const resetSignUp = useSignUpStore((state) => state.reset)
  const email = useLoginStore((state) => state.email)
  const password = useLoginStore((state) => state.password)
  const emailError = useLoginStore((state) => state.emailError)
  const passwordError = useLoginStore((state) => state.passwordError)
  const loginError = useLoginStore((state) => state.loginError)
  const isSubmitting = useLoginStore((state) => state.isSubmitting)
  const setEmail = useLoginStore((state) => state.setEmail)
  const setPassword = useLoginStore((state) => state.setPassword)
  const submitWithAuth = useLoginStore((state) => state.submitWithAuth)
  const navigate = useNavigate()

  useEffect(() => resetSignUp, [resetSignUp])

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!(await submitWithAuth())) return
    const profile = useSessionStore.getState().profile
    if (profile === 'student') void navigate({ to: '/student/dashboard' })
    else void navigate({ to: '/admin' })
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-12">
      <section className="page-enter panel-card flex w-full max-w-md flex-col gap-7 rounded-box p-6 sm:p-10">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-3">
          <p className="text-lg font-semibold">aTempo</p>
          <div className="order-last w-full sm:order-none sm:ml-auto sm:w-auto">
            <LanguagePicker size="xs" />
          </div>
          <ThemeToggle dark={dark} label={t('layout.darkTheme')} onToggle={onTheme} />
        </div>
        {signingUp ? (
          <>
            <div className="flex flex-col gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">{t('signUp.title')}</h1>
              <p className="text-base-content/65">{t('signUp.intro')}</p>
            </div>
            <SignUpForm
              onDone={() => void navigate({ to: '/admin' })}
              onCancel={resetSignUp}
            />
          </>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">{t('entry.title')}</h1>
              <p className="text-base-content/65">{t('entry.intro')}</p>
            </div>
            <form
              className="flex flex-col gap-5"
              noValidate
              onSubmit={(event) => void onSubmit(event)}
            >
              <div className="field">
                <label htmlFor="admin-email">{t('entry.email')}</label>
                <input
                  id="admin-email"
                  className={emailError ? 'input input-error w-full' : 'input w-full'}
                  type="email"
                  autoComplete="username"
                  value={email}
                  aria-invalid={emailError !== ''}
                  disabled={isSubmitting}
                  onChange={(event) => setEmail(event.target.value)}
                />
                {emailError ? <p className="text-sm text-error">{text(emailError)}</p> : null}
              </div>
              <div className="field">
                <label htmlFor="admin-password">{t('entry.password')}</label>
                <PasswordInput
                  id="admin-password"
                  labels={{ show: text('common.showPassword'), hide: text('common.hidePassword') }}
                  className={passwordError ? 'input input-error w-full' : 'input w-full'}
                  autoComplete="current-password"
                  value={password}
                  aria-invalid={passwordError !== ''}
                  disabled={isSubmitting}
                  onChange={(event) => setPassword(event.target.value)}
                />
                {passwordError ? <p className="text-sm text-error">{text(passwordError)}</p> : null}
              </div>
              <Button tone="primary" type="submit" disabled={isSubmitting}>
                {isSubmitting ? t('entry.signingIn') : t('entry.signIn')}
              </Button>
              {loginError ? (
                <Alert variant="soft" tone="error" role="alert">
                  <span>{text(loginError)}</span>
                </Alert>
              ) : null}
            </form>
            <p className="text-sm text-base-content/60">
              {t('entry.noAccount')}{' '}
              <TextLink
                as="button"
                tone="primary"
                type="button"
                className="font-medium"
                onClick={openSignUp}
              >
                {t('entry.signUp')}
              </TextLink>
            </p>
          </>
        )}
        <Link className={textLinkClassName({}, 'w-fit text-sm')} to="/">
          {t('entry.backToStudent')}
        </Link>
      </section>
    </main>
  )
}
