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
        <p className="alert alert-soft alert-error min-w-0 flex-1" role="alert">
          {t('history.noticesLoadError')}
        </p>
        <button className="btn btn-ghost" type="button" onClick={() => void loadNotices()}>
          {t('history.retry')}
        </button>
      </div>
    )
  }
  return (
    <p className="flex items-center gap-3 text-sm text-base-content/60" role="status">
      <span className="loading loading-spinner motion-reduce:animate-none" aria-hidden="true" />
      {t('history.noticesLoading')}
    </p>
  )
}
