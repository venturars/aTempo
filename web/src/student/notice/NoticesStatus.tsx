import { Alert, Button, Spinner } from 'atempo-ui'
import { useText } from '../../lang/useText'
import { useStudentNoticesStore } from './studentNoticesStore'

// La carga o el fallo de la lectura de avisos. Con los avisos ya leídos no pinta nada.
export function NoticesStatus(): React.JSX.Element | null {
  const t = useText()
  const status = useStudentNoticesStore((state) => state.status)
  const loadNotices = useStudentNoticesStore((state) => state.loadNotices)

  if (status === 'ready') return null
  if (status === 'error') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Alert as="p" variant="soft" tone="error" className="min-w-0 flex-1" role="alert">
          {t('history.noticesLoadError')}
        </Alert>
        <Button variant="ghost" type="button" onClick={() => void loadNotices()}>
          {t('history.retry')}
        </Button>
      </div>
    )
  }
  return (
    <p className="flex items-center gap-3 text-sm text-base-content/60" role="status">
      <Spinner className="motion-reduce:animate-none" />
      {t('history.noticesLoading')}
    </p>
  )
}
