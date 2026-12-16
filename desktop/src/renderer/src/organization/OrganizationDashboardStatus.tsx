import { Link } from '@tanstack/react-router'
import { Alert, Button, buttonClassName } from 'atempo-ui'
import { useText } from '../lang/useText'

export function OrganizationDashboardLoading(): React.JSX.Element {
  const t = useText()
  return (
    <main className="flex min-h-screen items-center justify-center p-4 md:p-8">
      <p role="status">{t('organization.status.loading')}</p>
    </main>
  )
}

export function OrganizationDashboardFailure({
  onRetry
}: {
  onRetry: () => void
}): React.JSX.Element {
  const t = useText()
  return (
    <main className="flex min-h-screen items-center justify-center p-4 md:p-8">
      <section className="flex w-full max-w-md flex-col gap-3">
        <Alert as="p" tone="error" role="alert">
          {t('organization.status.error')}
        </Alert>
        <Button tone="primary" className="w-fit" type="button" onClick={onRetry}>
          {t('organization.status.retry')}
        </Button>
      </section>
    </main>
  )
}

// Se muestra sin sesión con acceso al Resumen, o cuando el router responde 403.
export function OrganizationDashboardNoAccess(): React.JSX.Element {
  const t = useText()
  return (
    <main className="flex min-h-screen items-center justify-center p-4 md:p-8">
      <section className="flex w-full max-w-md flex-col gap-4 rounded-box bg-base-100 p-4 md:p-8">
        <h1 className="text-xl font-medium text-base-content">
          {t('organization.noAccess.title')}
        </h1>
        <p className="text-secondary">{t('organization.noAccess.body')}</p>
        <Link to="/" className={buttonClassName({ tone: 'primary' }, 'w-fit')}>
          {t('organization.noAccess.goToLogin')}
        </Link>
      </section>
    </main>
  )
}
