import { type ChangeEvent, type FormEvent } from 'react'
import { Alert, Button, PasswordInput, TextLink } from 'atempo-ui'
import { useText } from '../lang/useText'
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
  const text = useText()
  const errorText = useAdminErrorText()
  const values = useSignUpStore((state) => state.values)
  const errors = useSignUpStore((state) => state.errors)
  const formError = useSignUpStore((state) => state.formError)
  const isSubmitting = useSignUpStore((state) => state.isSubmitting)
  const organizationUncertain = useSignUpStore((state) => state.organizationUncertain)
  const registration = useSignUpStore((state) => state.registration)
  const accountCreated = Boolean(registration?.recoveryProof)
  const needsPassword = accountCreated && Boolean(registration?.requiresRecovery)
  const setValue = useSignUpStore((state) => state.setValue)
  const submit = useSignUpStore((state) => state.submit)
  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (await submit()) onDone()
  }

  return (
    <form className="flex flex-col gap-5" noValidate onSubmit={(event) => void onSubmit(event)}>
      {fields.map(({ field, label, type, autoComplete, hint }) => {
        const id = `sign-up-${field}`
        const error = errors[field]
        const note = error ?? (field === 'password' && accountCreated
          ? needsPassword ? 'signUp.currentPasswordHint' : 'signUp.passwordSetHint'
          : hint)
        const inputProps = {
          id,
          className: error ? 'input input-error w-full' : 'input w-full',
          autoComplete: field === 'password' && needsPassword ? 'current-password' : autoComplete,
          value: values[field],
          'aria-invalid': error !== undefined,
          'aria-describedby': note ? `${id}-note` : undefined,
          disabled: isSubmitting || (field === 'password' && accountCreated ? !needsPassword : organizationUncertain),
          onChange: (event: ChangeEvent<HTMLInputElement>) => setValue(field, event.target.value)
        }
        return (
          <div className="field" key={field}>
            <label htmlFor={id}>{t(field === 'password' && needsPassword ? 'signUp.currentPassword' : label)}</label>
            {type === 'password' ? (
              <PasswordInput
                {...inputProps}
                labels={{ show: text('common.showPassword'), hide: text('common.hidePassword') }}
              />
            ) : (
              <input {...inputProps} type={type} />
            )}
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
      <Button tone="primary" type="submit" disabled={isSubmitting}>
        {isSubmitting ? t('signUp.submitting') : t('signUp.submit')}
      </Button>
      {formError ? (
        <Alert variant="soft" tone="error" role="alert">
          <span>{errorText(formError)}</span>
        </Alert>
      ) : null}
      <p className="text-sm text-base-content/60">
        {t('signUp.haveAccount')}{' '}
        <TextLink
          as="button"
          tone="primary"
          type="button"
          className="font-medium"
          disabled={isSubmitting}
          onClick={onCancel}
        >
          {t('signUp.signIn')}
        </TextLink>
      </p>
    </form>
  )
}
