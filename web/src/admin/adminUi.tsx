import { ListPages, type PaginationState } from 'atempo-ui'
import type { Person } from './adminStore'
import {
  useAdminErrorText,
  useAdminNumber,
  useAdminText,
  type AdminError,
  type AdminTextKey
} from './adminText'

export function personRoleKey(person: Person): AdminTextKey {
  if (person.roles.includes('admin') && person.roles.includes('teacher')) {
    return 'roles.adminTeacher'
  }
  if (person.roles.includes('admin')) return 'roles.admin'
  return person.roles.includes('teacher') ? 'roles.teacher' : 'roles.student'
}

export function assignedTeacherNames(
  teachers: Person[],
  t: ReturnType<typeof useAdminText>
): string {
  return teachers
    .map((person) =>
      person.state === 'invited'
        ? t('common.withPendingInvitation', { name: person.name })
        : person.name
    )
    .join(', ')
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

export function AdminListPages({
  pages,
  range,
  navigation,
  className
}: {
  pages: PaginationState<unknown>
  range: AdminTextKey
  navigation: AdminTextKey
  className?: string
}): React.JSX.Element {
  const t = useAdminText()
  const formatNumber = useAdminNumber()
  return (
    <ListPages
      pages={pages}
      range={t(range, {
        from: formatNumber(pages.from),
        to: formatNumber(pages.to),
        total: formatNumber(pages.total)
      })}
      labels={{
        navigation: t(navigation),
        previous: t('common.pagination.previous'),
        next: t('common.pagination.next'),
        page: (page) => t('common.pagination.page', { page })
      }}
      className={className}
    />
  )
}
