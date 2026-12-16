import { useState, type FormEvent } from 'react'
import { useAdminStore, type Person } from './adminStore'
import { useAdminText, type AdminError } from './adminText'
import { FormError } from './adminUi'
import { Button } from 'atempo-ui'

type PersonFields = {
  firstName: string
  lastName: string
  identificationDocument: string
  email: string
  birthDate: string
  phone: string
}

export function PersonForm({
  person,
  onCancel,
  onSaved
}: {
  person?: Person
  onCancel: () => void
  onSaved: (name: string) => void
}): React.JSX.Element {
  const invitePerson = useAdminStore((state) => state.invitePerson)
  const updatePerson = useAdminStore((state) => state.updatePerson)
  const updateAdmin = useAdminStore((state) => state.updateAdmin)
  // El admin es único: en su cuenta no elige rol, solo si también da clase.
  const isAdmin = person?.roles.includes('admin') ?? false
  const [fields, setFields] = useState<PersonFields>({
    firstName: person?.firstName ?? '',
    lastName: person?.lastName ?? '',
    identificationDocument: person?.identificationDocument ?? '',
    email: person?.email ?? '',
    birthDate: person?.birthDate ?? '',
    phone: person?.phone ?? ''
  })
  const [role, setRole] = useState<'teacher' | 'student'>(
    person?.roles.includes('teacher') ? 'teacher' : 'student'
  )
  const [teaches, setTeaches] = useState(person?.roles.includes('teacher') ?? false)
  const [error, setError] = useState<AdminError | ''>('')
  const [isSaving, setIsSaving] = useState(false)
  const t = useAdminText()

  function change(field: keyof PersonFields, value: string): void {
    setFields((current) => ({ ...current, [field]: value }))
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (isSaving) return
    setIsSaving(true)
    let result: Awaited<ReturnType<typeof invitePerson>>
    try {
      result = isAdmin
        ? await updateAdmin({ ...fields, teaches })
        : person
          ? await updatePerson(person.id, { ...fields, role })
          : await invitePerson({ ...fields, role })
    } finally {
      setIsSaving(false)
    }
    if (!result.ok) {
      setError(result.error)
      return
    }
    onSaved(result.value.name)
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void onSubmit(event)}
      className="flex max-w-2xl flex-col gap-5"
      aria-label={person ? t('personForm.edit') : t('personForm.invite')}
    >
      <h2 className="text-lg font-semibold">
        {person ? t('personForm.edit') : t('personForm.newInvitation')}
      </h2>
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          autoFocus
          id="person-first-name"
          label={t('personForm.firstName')}
          autoComplete="given-name"
          value={fields.firstName}
          onChange={(value) => change('firstName', value)}
        />
        <TextField
          id="person-last-name"
          label={t('personForm.lastName')}
          autoComplete="family-name"
          value={fields.lastName}
          onChange={(value) => change('lastName', value)}
        />
        <TextField
          id="person-document"
          label={t('personForm.document')}
          hint={t('personForm.documentHint')}
          autoComplete="off"
          value={fields.identificationDocument}
          onChange={(value) => change('identificationDocument', value)}
        />
        <TextField
          id="person-email"
          label={t('personForm.email')}
          type="email"
          autoComplete="email"
          hint={isAdmin ? t('personForm.ownEmailHint') : ''}
          disabled={isAdmin}
          value={fields.email}
          onChange={(value) => change('email', value)}
        />
        <TextField
          id="person-birth-date"
          label={t('personForm.birthDate')}
          type="date"
          autoComplete="off"
          value={fields.birthDate}
          onChange={(value) => change('birthDate', value)}
        />
        <TextField
          id="person-phone"
          label={t('personForm.phone')}
          type="tel"
          autoComplete="tel"
          value={fields.phone}
          onChange={(value) => change('phone', value)}
        />
      </div>
      {isAdmin ? (
        <label className="flex items-center gap-3">
          <input
            className="toggle toggle-primary"
            type="checkbox"
            role="switch"
            checked={teaches}
            onChange={(event) => setTeaches(event.target.checked)}
          />
          {t('personForm.alsoTeacher')}
        </label>
      ) : (
        <div className="field sm:max-w-xs">
          <label htmlFor="person-role">{t('personForm.role')}</label>
          <select
            id="person-role"
            className="select w-full"
            value={role}
            onChange={(event) => setRole(event.target.value === 'teacher' ? 'teacher' : 'student')}
          >
            <option value="student">{t('roles.student')}</option>
            <option value="teacher">{t('roles.teacher')}</option>
          </select>
        </div>
      )}
      <FormError message={error} />
      <div className="flex flex-wrap gap-3">
        <Button tone="primary" type="submit" disabled={isSaving}>
          {isSaving
            ? t('common.saving')
            : person
              ? t('common.saveChanges')
              : t('personForm.prepareInvitation')}
        </Button>
        <Button variant="ghost" type="button" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  )
}

function TextField({
  id,
  label,
  hint = '',
  type = 'text',
  autoComplete,
  autoFocus = false,
  disabled = false,
  value,
  onChange
}: {
  id: string
  label: string
  hint?: string
  type?: 'text' | 'email' | 'date' | 'tel'
  autoComplete: string
  autoFocus?: boolean
  disabled?: boolean
  value: string
  onChange: (value: string) => void
}): React.JSX.Element {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        autoFocus={autoFocus}
        id={id}
        className="input w-full"
        type={type}
        autoComplete={autoComplete}
        disabled={disabled}
        value={value}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-base-content/60">
          {hint}
        </p>
      ) : null}
    </div>
  )
}
