import { useEffect, useId, useRef, useState } from 'react'
import type { MutationResult } from './adminStore'
import { useAdminText, type AdminError } from './adminText'
import { FormError } from './adminUi'

export function DeleteConfirmation({
  title,
  description,
  onConfirm,
  onCancel,
  onDeleted
}: {
  title: string
  description: string
  onConfirm: () => MutationResult<null> | Promise<MutationResult<null>>
  onCancel: () => void
  onDeleted: () => void
}): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const descriptionId = useId()
  const [error, setError] = useState<AdminError | ''>('')
  const [isDeleting, setIsDeleting] = useState(false)
  const t = useAdminText()

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  async function confirm(): Promise<void> {
    if (isDeleting) return
    setError('')
    setIsDeleting(true)
    let result: MutationResult<null>
    try {
      result = await onConfirm()
    } finally {
      setIsDeleting(false)
    }
    if (!result.ok) {
      setError(result.error)
      return
    }
    onDeleted()
  }

  return (
    <dialog
      ref={dialog}
      className="modal"
      aria-labelledby={headingId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault()
        if (!isDeleting) onCancel()
      }}
    >
      <div className="modal-box flex flex-col gap-5">
        <h2 id={headingId} className="text-lg font-semibold">
          {title}
        </h2>
        <p id={descriptionId}>{description}</p>
        <FormError message={error} />
        <div className="flex justify-end gap-3">
          <button autoFocus type="button" className="btn" onClick={onCancel} disabled={isDeleting}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-error"
            disabled={isDeleting}
            onClick={() => void confirm()}
          >
            {isDeleting ? t('common.deleting') : t('common.delete')}
          </button>
        </div>
      </div>
    </dialog>
  )
}
