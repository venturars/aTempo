import { useEffect, type FormEvent } from 'react'
import { useAdminErrorText, useAdminText, type AdminTextKey } from './adminText'
import { useSignUpStore, type SignUpField } from './signUpStore'

const fields: {
  field: SignUpField
  label: AdminTextKey
  type: 'text' | 'email' | 'password'
  autoComplete: string
  hint?: AdminTextKey
}[] = [
  {
    field: 'organizationName',
    label: 'signUp.organizationName',
    type: 'text',
    autoComplete: 'organization'
  },
  { field: 'document', label: 'signUp.document', type: 'text', autoComplete: 'off' },
  { field: 'firstName', label: 'signUp.firstName', type: 'text', autoComplete: 'given-name' },
  { field: 'lastName', label: 'signUp.lastName', type: 'text', autoComplete: 'family-name' },
  { field: 'email', label: 'signUp.email', type: 'email', autoComplete: 'email' },
  {
    field: 'password',
    label: 'signUp.password',
    type: 'password',
    autoComplete: 'new-password',
    hint: 'signUp.passwordHint'
  }
]

export function SignUpForm({
  onDone,
  onCancel
}: {
  onDone: () => void
  onCancel: () => void
}): React.JSX.Element {
  const t = useAdminText()
  const errorText = useAdminErrorText()
  const values = useSignUpStore((state) => state.values)
  const errors = useSignUpStore((state) => state.errors)
  const formError = useSignUpStore((state) => state.formError)
  const isSubmitting = useSignUpStore((state) => state.isSubmitting)
  const setValue = useSignUpStore((state) => state.setValue)
  const submit = useSignUpStore((state) => state.submit)
  const reset = useSignUpStore((state) => state.reset)

  useEffect(() => reset, [reset])

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (await submit()) onDone()
  }

  return (
    <form className="flex flex-col gap-5" noValidate onSubmit={(event) => void onSubmit(event)}>
      {fields.map(({ field, label, type, autoComplete, hint }) => {
        const id = `sign-up-${field}`
        const error = errors[field]
        const note = error ?? hint
        return (
          <div className="field" key={field}>
            <label htmlFor={id}>{t(label)}</label>
            <input
              id={id}
              className={error ? 'input input-error w-full' : 'input w-full'}
              type={type}
              autoComplete={autoComplete}
              value={values[field]}
              aria-invalid={error !== undefined}
              aria-describedby={note ? `${id}-note` : undefined}
              disabled={isSubmitting}
              onChange={(event) => setValue(field, event.target.value)}
            />
            {note ? (
              <p
                id={`${id}-note`}
                className={error ? 'text-sm text-error' : 'text-sm text-base-content/60'}
              >
                {t(note)}
              </p>
            ) : null}
          </div>
        )
      })}
      <button className="btn btn-primary" type="submit" disabled={isSubmitting}>
        {isSubmitting ? t('signUp.submitting') : t('signUp.submit')}
      </button>
      {formError ? (
        <div className="alert alert-soft alert-error" role="alert">
          <span>{errorText(formError)}</span>
        </div>
      ) : null}
      <p className="text-sm text-base-content/60">
        {t('signUp.haveAccount')}{' '}
        <button
          type="button"
          className="link link-primary font-medium"
          disabled={isSubmitting}
          onClick={onCancel}
        >
          {t('signUp.signIn')}
        </button>
      </p>
    </form>
  )
}
