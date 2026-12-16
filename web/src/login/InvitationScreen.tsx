import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Alert, Button, PasswordInput } from 'atempo-ui'
import {
  acceptWebInvitation,
  registerInvitedWebAccount,
  WebInvitationError,
  type WebSession
} from '../auth/webSession'
import { LanguagePicker } from '../lang/LanguagePicker'
import type { TextKey } from '../lang/messages'
import { useText } from '../lang/useText'
import { invalidateWebSession, useSessionStore } from '../session/sessionStore'
import { validateLogin } from './validateLogin'

const errors: Readonly<Record<string, TextKey>> = {
  INVALID_CREDENTIALS: 'login.errors.wrongCredentials',
  INVALID_TOKEN: 'invitation.signInRequired',
  UNAUTHENTICATED: 'invitation.signInRequired',
  WEB_SESSION_CHANGED: 'invitation.signInRequired',
  VALIDATION: 'invitation.invalid',
  NOT_FOUND: 'invitation.invalid',
  INVITATION_EXPIRED: 'invitation.expired',
  INVITATION_ALREADY_USED: 'invitation.used',
  FORBIDDEN: 'invitation.refused',
  INVITATION_ACCOUNT_EXISTS: 'invitation.accountExists',
  INVITATION_SIGNUP_INVALID: 'invitation.invalidSignup'
}

export function InvitationScreen({
  token,
  onClose,
  onAccepted
}: {
  token: string | null
  onClose: () => void
  onAccepted: (session: WebSession) => void
}): React.JSX.Element {
  const t = useText()
  const currentEmail = useSessionStore((state) => state.email)
  const [signup, setSignup] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState<TextKey | ''>('')
  const [error, setError] = useState<TextKey | ''>(token === null ? 'invitation.invalid' : '')
  const [busy, setBusy] = useState(false)
  const active = useRef(false)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const closed =
    error === 'invitation.invalid' || error === 'invitation.expired' || error === 'invitation.used'

  function switchMode(nextSignup: boolean): void {
    setSignup(nextSignup)
    setPassword('')
    setError('')
    setNotice('')
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const validation = validateLogin(email, password)
    if (validation.email || validation.password) {
      setError(validation.email || validation.password)
      return
    }
    await run({ email, password })
  }

  async function run(credentials?: { email: string; password: string }): Promise<void> {
    const confirmedEmail = credentials?.email ?? currentEmail
    if (token === null || confirmedEmail === null || closed || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (signup && credentials) {
        await registerInvitedWebAccount(credentials)
        setSignup(false)
        setNotice('invitation.verifyEmail')
      } else {
        const session = await acceptWebInvitation(
          token,
          confirmedEmail,
          credentials,
          () => useSessionStore.getState().clearSession(),
          () => active.current
        )
        if (active.current) onAccepted(session)
      }
    } catch (failure) {
      const message = failure instanceof WebInvitationError && Object.hasOwn(errors, failure.code)
        ? errors[failure.code]
        : undefined
      if (failure instanceof WebInvitationError && failure.code === 'WEB_SESSION_CHANGED') {
        invalidateWebSession({ refresh: false })
      }
      if (message === 'invitation.accountExists') setSignup(false)
      setError(message ?? 'invitation.unavailable')
    } finally {
      setPassword('')
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4 md:p-8">
      <section className="panel-card flex w-full max-w-md flex-col gap-5 rounded-box p-6 md:p-10">
        <div className="flex items-center justify-between gap-3">
          <p className="text-lg font-semibold">aTempo</p>
          <LanguagePicker size="xs" />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">{t('invitation.title')}</h1>
        {error && <Alert role="alert" tone="error" variant="soft">{t(error)}</Alert>}
        {notice && <Alert role="status" tone="info" variant="soft">{t(notice)}</Alert>}
        {!closed && token !== null && (
          <>
            <form className="flex flex-col gap-4" noValidate onSubmit={(event) => void submit(event)}>
              <div className="field">
                <label htmlFor="invitation-email">{t('login.email')}</label>
                <input
                  id="invitation-email"
                  className="input w-full"
                  type="email"
                  autoComplete="username"
                  value={email}
                  disabled={busy}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="invitation-password">{t('login.password')}</label>
                <PasswordInput
                  id="invitation-password"
                  labels={{ show: t('common.showPassword'), hide: t('common.hidePassword') }}
                  autoComplete={signup ? 'new-password' : 'current-password'}
                  value={password}
                  disabled={busy}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
              <Button tone="primary" type="submit" disabled={busy}>
                {t(busy ? 'invitation.working' : signup ? 'invitation.createAccount' : 'invitation.signIn')}
              </Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => switchMode(!signup)}>
                {t(signup ? 'invitation.haveAccount' : 'invitation.needAccount')}
              </Button>
            </form>
            {!signup && currentEmail !== null && (
              <Button type="button" disabled={busy} onClick={() => void run()}>
                {t('invitation.useSession', { email: currentEmail })}
              </Button>
            )}
            <Button as="a" variant="ghost" href={`atempo://invite#token=${token}`}>
              {t('invitation.openDesktop')}
            </Button>
          </>
        )}
        <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
          {t(closed ? 'invitation.backToLogin' : 'invitation.cancel')}
        </Button>
      </section>
    </main>
  )
}
