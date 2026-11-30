import type { Person } from './adminStore'
import { useAdminErrorText, useAdminText, type AdminError, type AdminTextKey } from './adminText'

export function personRoleKey(person: Person): AdminTextKey {
  if (person.roles.includes('admin') && person.roles.includes('teacher')) {
    return 'roles.adminTeacher'
  }
  if (person.roles.includes('admin')) return 'roles.admin'
  return person.roles.includes('teacher') ? 'roles.teacher' : 'roles.student'
}

export function PersonState({ person }: { person: Person }): React.JSX.Element {
  const t = useAdminText()
  return (
    <span className="text-sm text-base-content/60">
      {person.state === 'invited' ? t('common.pendingInvitation') : t('common.active')}
    </span>
  )
}

export function FormError({ message }: { message: AdminError | '' }): React.JSX.Element | null {
  const errorText = useAdminErrorText()
  return message ? (
    <p className="text-sm text-error" role="alert">
      {errorText(message)}
    </p>
  ) : null
}

export function PageHeading({
  title,
  description,
  children
}: {
  title: string
  description?: string
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-start justify-between gap-5">
      <div className="flex min-w-0 flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description ? <p className="text-base-content/60">{description}</p> : null}
      </div>
      {children}
    </div>
  )
}
