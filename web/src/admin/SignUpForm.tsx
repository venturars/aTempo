import { useEffect, type FormEvent } from 'react'
import { useSignUpStore, type SignUpField } from './signUpStore'

const fields: {
  field: SignUpField
  label: string
  type: 'text' | 'email' | 'password'
  autoComplete: string
  hint?: string
}[] = [
  {
    field: 'organizationName',
    label: 'Nombre de la organización',
    type: 'text',
    autoComplete: 'organization'
  },
  {
    field: 'document',
    label: 'Documento de identidad (CIF, NIF, NIE o pasaporte)',
    type: 'text',
    autoComplete: 'off'
  },
  { field: 'firstName', label: 'Nombre', type: 'text', autoComplete: 'given-name' },
  { field: 'lastName', label: 'Apellidos', type: 'text', autoComplete: 'family-name' },
  { field: 'email', label: 'Correo', type: 'email', autoComplete: 'email' },
  {
    field: 'password',
    label: 'Contraseña',
    type: 'password',
    autoComplete: 'new-password',
    hint: 'Al menos 8 caracteres.'
  }
]

export function SignUpForm({
  onDone,
  onCancel
}: {
  onDone: () => void
  onCancel: () => void
}): React.JSX.Element {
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
        const error = errors[field] ?? ''
        const note = error !== '' ? error : (hint ?? '')
        return (
          <div className="field" key={field}>
            <label htmlFor={id}>{label}</label>
            <input
              id={id}
              className={error !== '' ? 'input input-error w-full' : 'input w-full'}
              type={type}
              autoComplete={autoComplete}
              value={values[field]}
              aria-invalid={error !== ''}
              aria-describedby={note !== '' ? `${id}-note` : undefined}
              disabled={isSubmitting}
              onChange={(event) => setValue(field, event.target.value)}
            />
            {note !== '' ? (
              <p
                id={`${id}-note`}
                className={error !== '' ? 'text-sm text-error' : 'text-sm text-base-content/60'}
              >
                {note}
              </p>
            ) : null}
          </div>
        )
      })}
      <button className="btn btn-primary" type="submit" disabled={isSubmitting}>
        {isSubmitting ? 'Creando la cuenta…' : 'Crear cuenta'}
      </button>
      {formError ? (
        <div className="alert alert-soft alert-error" role="alert">
          <span>{formError}</span>
        </div>
      ) : null}
      <p className="text-sm text-base-content/60">
        ¿Ya tienes cuenta?{' '}
        <button
          type="button"
          className="link link-primary font-medium"
          disabled={isSubmitting}
          onClick={onCancel}
        >
          Entrar
        </button>
      </p>
    </form>
  )
}
