import { useState, type FormEvent } from 'react'
import { Alert, Button } from 'atempo-ui'
import type {
  AuthUser,
  InvitationFailure,
  InvitationPrompt,
  InvitationResult
} from '../../../preload/auth'
import { DesktopThemeToggle } from '../DesktopThemeToggle'
import { LanguagePicker } from '../lang/LanguagePicker'
import type { TextKey } from '../lang/messages'
import { useText } from '../lang/useText'
import { afterPendingLogout } from '../session/sessionStore'
import { Field, InvitePanel } from './LoginScreen'
import { validateLogin, type LoginErrors } from './validateLogin'

const failureMessages: Record<InvitationFailure, TextKey> = {
  credentials: 'login.errors.invalid',
  'secure-storage': 'login.errors.secureStorage',
  'password-policy': 'login.authInvitation.passwordPolicy',
  'existing-account': 'login.authInvitation.existingAccount',
  forbidden: 'login.authInvitation.forbidden',
  'invalid-link': 'login.notices.unknownLink',
  expired: 'login.authInvitation.expired',
  used: 'login.notices.usedLink',
  unavailable: 'login.authInvitation.unavailable'
}

export function AuthInvitationScreen({
  invitation,
  onClose,
  onAccepted
}: {
  invitation: InvitationPrompt
  onClose: () => void
  onAccepted: (user: AuthUser) => boolean
}): React.JSX.Element {
  const t = useText()
  const [mode, setMode] = useState<'accept' | 'register'>('accept')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<LoginErrors>({ email: '', password: '' })
  const [status, setStatus] = useState<InvitationResult | null>(null)
  const [busy, setBusy] = useState(false)
  const creating = mode === 'register'
  const failure = status?.kind === 'failed' ? status.reason : null
  const ended =
    invitation.state !== 'ready' ||
    failure === 'invalid-link' ||
    failure === 'expired' ||
    failure === 'used'
  const errorMessage =
    invitation.state === 'unconfigured'
      ? 'login.authInvitation.notConfigured'
      : invitation.state === 'invalid'
        ? 'login.notices.unknownLink'
        : failure === null
          ? null
          : failureMessages[failure]

  function switchMode(): void {
    setMode(creating ? 'accept' : 'register')
    setPassword('')
    setErrors({ email: '', password: '' })
    setStatus(null)
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (busy || ended) return
    const validation = validateLogin(email, password)
    if (creating && password.length < 8 && validation.password === '') {
      validation.password = 'login.errors.passwordTooShort'
    }
    setErrors(validation)
    setStatus(null)
    if (validation.email || validation.password) return

    setBusy(true)
    setPassword('')
    try {
      await afterPendingLogout()
      const inviteApi = window.api.invitation
      const result = await inviteApi[mode](invitation.id, { email, password })
      if (result.kind === 'accepted') {
        if (!onAccepted(result.user)) setStatus({ kind: 'failed', reason: 'unavailable' })
        return
      }
      if (result.kind === 'registered') setMode('accept')
      setStatus(result)
    } catch {
      setStatus({ kind: 'failed', reason: 'unavailable' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-screen flex-col gap-8 p-4 md:flex-row md:p-8">
      <InvitePanel />
      <section className="flex w-full max-w-md flex-col gap-6 rounded-box bg-base-100 p-4 md:p-8">
        <div className="flex items-center justify-end gap-3">
          <LanguagePicker size="xs" />
          <DesktopThemeToggle />
        </div>
        <h1 className="text-2xl font-medium">
          {t(creating ? 'login.authInvitation.createTitle' : 'login.authInvitation.title')}
        </h1>
        {status?.kind === 'registered' ? (
          <Alert as="p" tone="info" variant="soft" role="status">
            {t('login.authInvitation.verify')}
          </Alert>
        ) : null}
        {errorMessage !== null ? (
          <Alert as="p" tone="error" variant="soft" role="alert">
            {t(errorMessage)}
          </Alert>
        ) : null}
        {!ended ? (
          <form className="flex flex-col gap-5" noValidate onSubmit={(event) => void submit(event)}>
            <Field
              id="invitation-email"
              label={t('login.form.email')}
              type="email"
              autoComplete="username"
              value={email}
              error={errors.email}
              disabled={busy}
              onChange={setEmail}
            />
            <Field
              id="invitation-password"
              label={t('login.form.password')}
              type="password"
              autoComplete={creating ? 'new-password' : 'current-password'}
              value={password}
              error={errors.password}
              disabled={busy}
              onChange={setPassword}
              hint={creating ? t('login.activate.passwordHint') : ''}
            />
            <Button tone="primary" type="submit" disabled={busy}>
              {t(
                busy
                  ? 'login.authInvitation.waiting'
                  : creating
                    ? 'login.authInvitation.create'
                    : 'login.authInvitation.accept'
              )}
            </Button>
            <Button type="button" variant="ghost" onClick={switchMode} disabled={busy}>
              {t(creating ? 'login.authInvitation.haveAccount' : 'login.authInvitation.create')}
            </Button>
          </form>
        ) : null}
        <Button type="button" onClick={onClose} disabled={busy}>
          {t(ended ? 'login.authInvitation.return' : 'common.cancel')}
        </Button>
      </section>
    </main>
  )
}
