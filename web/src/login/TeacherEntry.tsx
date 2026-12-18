import { Alert, Button } from 'atempo-ui'
import { LanguagePicker } from '../lang/LanguagePicker'
import { useText } from '../lang/useText'
import { useSessionStore } from '../session/sessionStore'

export function TeacherEntry(): React.JSX.Element {
  const t = useText()
  const email = useSessionStore((state) => state.email)
  const signOut = useSessionStore((state) => state.endStudentSession)
  const isLoggingOut = useSessionStore((state) => state.isLoggingOut)
  const logoutError = useSessionStore((state) => state.logoutError)
  return (
    <main className="flex min-h-screen items-center justify-center p-4 md:p-8">
      <section className="panel-card flex w-full max-w-md flex-col gap-5 rounded-box p-6 md:p-10">
        <div className="flex items-center justify-between gap-3">
          <p className="text-lg font-semibold">aTempo</p>
          <LanguagePicker size="xs" />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">{t('invitation.teacherTitle')}</h1>
        <p>{t('invitation.teacherDesktop', { email: email ?? '' })}</p>
        <Button as="a" tone="primary" href="atempo://open">
          {t('invitation.openDesktop')}
        </Button>
        <Button type="button" variant="ghost" disabled={isLoggingOut} onClick={() => void signOut()}>
          {t(isLoggingOut ? 'common.signingOut' : 'common.signOut')}
        </Button>
        {logoutError && <Alert role="alert" tone="error" variant="soft">{t(logoutError)}</Alert>}
      </section>
    </main>
  )
}
