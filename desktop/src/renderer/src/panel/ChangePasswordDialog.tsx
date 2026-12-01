import { useEffect, useRef, useState, type FormEvent } from 'react'
import { PasswordInput } from 'atempo-ui'
import type { TextKey } from '../lang/messages'
import { useText } from '../lang/useText'
import { useTeacherAccountsStore } from '../login/teacherAccounts'

export function ChangePasswordDialog({
  onClose,
  onSaved
}: {
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const t = useText()
  const passwordLabels = { show: t('common.showPassword'), hide: t('common.hidePassword') }
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState<TextKey | ''>('')

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  function save(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const result = useTeacherAccountsStore
      .getState()
      .changePassword(
        String(fields.get('current') ?? ''),
        String(fields.get('next') ?? ''),
        String(fields.get('confirmation') ?? '')
      )
    if (result) {
      setError(result)
      return
    }
    dialog.current?.close()
    onSaved()
  }

  return (
    <dialog ref={dialog} className="modal" aria-labelledby="password-title" onClose={onClose}>
      <form className="modal-box flex flex-col gap-4" onSubmit={save} onChange={() => setError('')}>
        <h2 id="password-title" className="text-lg font-medium">
          {t('panel.password.title')}
        </h2>
        {/* Etiquetas con htmlFor: dentro de un label, el botón de ojo se sumaría al nombre del campo. */}
        <div className="flex flex-col gap-2">
          <label htmlFor="current-password">{t('panel.password.current')}</label>
          <PasswordInput
            labels={passwordLabels}
            id="current-password"
            name="current"
            autoComplete="current-password"
            autoFocus
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="next-password">{t('panel.password.next')}</label>
          <PasswordInput
            labels={passwordLabels}
            id="next-password"
            name="next"
            autoComplete="new-password"
            aria-describedby="new-password-hint"
            required
          />
          <span id="new-password-hint" className="text-sm text-base-content/60">
            {t('panel.password.hint')}
          </span>
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="confirmation-password">{t('panel.password.confirmation')}</label>
          <PasswordInput
            labels={passwordLabels}
            id="confirmation-password"
            name="confirmation"
            autoComplete="new-password"
            required
          />
        </div>
        {error ? (
          <p className="text-sm text-error" role="alert">
            {t(error)}
          </p>
        ) : null}
        <div className="modal-action mt-0">
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="btn btn-primary">
            {t('panel.password.save')}
          </button>
        </div>
      </form>
    </dialog>
  )
}
