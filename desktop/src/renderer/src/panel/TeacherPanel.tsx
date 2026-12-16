import { Navigate, useNavigate } from '@tanstack/react-router'
import { Alert, Button } from 'atempo-ui'
import { useText } from '../lang/useText'
import { teacherDemoAccount } from '../login/teacherDemoAccount'
import { PanelScreen } from './PanelScreen'
import { useSessionStore } from '../session/sessionStore'

export function TeacherPanel(): React.JSX.Element | null {
  const authConfigured = useSessionStore((state) => state.authConfigured)
  const profile = useSessionStore((state) => state.profile)
  const email = useSessionStore((state) => state.email)

  if (authConfigured === null) return null
  if (!authConfigured || email === teacherDemoAccount.email) return <PanelScreen />
  if (profile !== 'teacher') return <Navigate to="/" replace />

  // Las rutas de Hoy todavía usan una sesión de ejemplo y un roster compartido.
  return <TeacherAccountPanel />
}

function TeacherAccountPanel(): React.JSX.Element {
  const t = useText()
  const navigate = useNavigate()
  const name = useSessionStore((state) => state.name)
  const endSession = useSessionStore((state) => state.endSession)

  function signOut(): void {
    endSession()
    void navigate({ to: '/', replace: true })
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4 md:p-8">
      <section className="flex w-full max-w-3xl flex-col gap-5 rounded-box bg-base-100 p-6 md:p-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">{t('panel.accountHome.title')}</h1>
            <p className="mt-2 text-base-content/70">{name}</p>
          </div>
          <Button type="button" size="sm" variant="ghost" onClick={signOut}>
            {t('common.logOut')}
          </Button>
        </div>
        <Alert role="status" variant="soft" tone="info">
          {t('panel.accountHome.attendanceUnavailable')}
        </Alert>
      </section>
    </main>
  )
}
