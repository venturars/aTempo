import { useState } from 'react'
import { Button, usePagination } from 'atempo-ui'
import { pageSize } from '../shared/pageSize'
import { useAdminStore, type Person } from './adminStore'
import { PersonForm } from './PersonForm'
import { DeleteConfirmation } from './DeleteConfirmation'
import { useAdminText, type AdminError, type AdminMessage } from './adminText'
import { AdminListPages, FormError, PageHeading, PersonState, personRoleKey } from './adminUi'
import { filterPeople, noPeopleFilters, type PeopleFilters } from './peopleFilters'

type PeopleNotice = AdminMessage & { tone?: 'failure' | 'pending' }
type NoticeSource = PeopleNotice | { invitationId: string }

function invitationNotice(person: Person): PeopleNotice {
  const values = { name: person.name }
  switch (person.invitationDeliveryStatus) {
    case 'sent':
      return { key: 'people.delivery.sentNotice', values }
    case 'failed':
      return { key: 'people.delivery.failedNotice', values, tone: 'failure' }
    case 'sending':
      return { key: 'people.delivery.sendingNotice', values, tone: 'pending' }
    case 'unsent':
      return { key: 'people.delivery.unsentNotice', values, tone: 'pending' }
    default:
      return { key: 'people.invited', values }
  }
}

export function PeopleScreen(): React.JSX.Element {
  const people = useAdminStore((state) => state.people)
  const organization = useAdminStore((state) => state.organization)
  const [creating, setCreating] = useState(false)
  const [noticeSource, setNotice] = useState<NoticeSource | null>(null)
  const [editing, setEditing] = useState<Person | null>(null)
  const [deleting, setDeleting] = useState<Person | null>(null)
  const [filters, setFilters] = useState<PeopleFilters>(noPeopleFilters)
  const { courses, currentPersonId, deletePerson } = useAdminStore()
  const t = useAdminText()
  const invitedPerson =
    noticeSource && 'invitationId' in noticeSource
      ? people.find((person) => person.id === noticeSource.invitationId)
      : undefined
  const notice =
    noticeSource && 'key' in noticeSource
      ? noticeSource
      : invitedPerson?.state === 'invited'
        ? invitationNotice(invitedPerson)
        : null
  const noticeTone =
    notice?.tone === 'failure' ? 'text-error' : notice?.tone === 'pending' ? '' : 'text-success'
  const organizationCourses = courses.filter((course) => course.organizationId === organization.id)
  const members = filterPeople(
    people.filter((person) => person.organizationId === organization.id),
    organizationCourses,
    filters
  )

  function changeFilters(change: Partial<PeopleFilters>): void {
    setFilters({ ...filters, ...change })
  }

  return (
    <>
      <PageHeading title={t('people.title')} description={t('people.description')}>
        {!creating && !editing ? (
          <Button
            tone="primary"
            type="button"
            onClick={() => {
              setNotice(null)
              setCreating(true)
            }}
          >
            {t('people.invite')}
          </Button>
        ) : null}
      </PageHeading>
      {creating ? (
        <PersonForm
          onCancel={() => setCreating(false)}
          onSaved={(person) => {
            setCreating(false)
            setNotice({ invitationId: person.id })
          }}
        />
      ) : null}
      {editing ? (
        <PersonForm
          key={editing.id}
          person={editing}
          onCancel={() => setEditing(null)}
          onSaved={(person) => {
            setEditing(null)
            setNotice({ key: 'people.updated', values: { name: person.name } })
          }}
        />
      ) : null}
      {deleting ? (
        <DeleteConfirmation
          title={t('people.deleteTitle')}
          description={
            deleting.roles.includes('student')
              ? t('people.deleteStudent', {
                  name: deleting.name,
                  count: courses.filter(
                    (course) =>
                      course.organizationId === organization.id &&
                      course.studentIds.includes(deleting.id)
                  ).length
                })
              : t('people.deleteTeacher', { name: deleting.name })
          }
          onConfirm={() => deletePerson(deleting.id)}
          onCancel={() => setDeleting(null)}
          onDeleted={() => {
            if (editing?.id === deleting.id) setEditing(null)
            setDeleting(null)
            setNotice({ key: 'people.deleted' })
          }}
        />
      ) : null}
      {notice ? (
        <p
          role={notice.tone === 'failure' ? 'alert' : 'status'}
          className={`text-sm ${noticeTone}`}
        >
          {t(notice.key, notice.values)}
        </p>
      ) : null}
      <div className="flex min-w-0 flex-col gap-4">
        {creating || editing ? null : (
          <>
            <div className="flex flex-col gap-4 sm:flex-row">
              <div className="field sm:flex-1">
                <label htmlFor="people-filter-name">{t('people.name')}</label>
                <input
                  id="people-filter-name"
                  className="input w-full"
                  type="search"
                  value={filters.name}
                  onChange={(event) => changeFilters({ name: event.target.value })}
                />
              </div>
              <div className="field sm:w-48">
                <label htmlFor="people-filter-role">{t('people.role')}</label>
                <select
                  id="people-filter-role"
                  className="select w-full"
                  value={filters.role}
                  onChange={(event) =>
                    changeFilters({ role: event.target.value as PeopleFilters['role'] })
                  }
                >
                  <option value="">{t('people.filters.all')}</option>
                  <option value="teacher">{t('roles.teacher')}</option>
                  <option value="student">{t('roles.student')}</option>
                </select>
              </div>
              <div className="field sm:w-56">
                <label htmlFor="people-filter-course">{t('people.filters.course')}</label>
                <select
                  id="people-filter-course"
                  className="select w-full"
                  value={filters.courseId}
                  onChange={(event) => changeFilters({ courseId: event.target.value })}
                >
                  <option value="">{t('people.filters.all')}</option>
                  {organizationCourses.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {members.length === 0 ? (
              <div className="flex flex-col items-start gap-3">
                <p className="text-base-content/60">{t('people.filters.noMatch')}</p>
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => changeFilters(noPeopleFilters)}
                >
                  {t('people.filters.clear')}
                </Button>
              </div>
            ) : null}
          </>
        )}
        {/* Oculta y no desmontada: así conserva la página en la que estabas al editar o invitar.
            La key cambia con los filtros: al filtrar, vuelve a la página 1. */}
        <PeopleTable
          key={JSON.stringify(filters)}
          hidden={creating || editing !== null || members.length === 0}
          people={members}
          currentPersonId={currentPersonId}
          onEdit={(person) => {
            setCreating(false)
            setEditing(person)
            setNotice(null)
          }}
          onDelete={setDeleting}
        />
      </div>
    </>
  )
}

export function PeopleTable({
  hidden = false,
  people,
  currentPersonId,
  onEdit,
  onDelete
}: {
  hidden?: boolean
  people: Person[]
  currentPersonId: string | null
  onEdit: (person: Person) => void
  onDelete: (person: Person) => void
}): React.JSX.Element {
  const t = useAdminText()
  const pages = usePagination(people, pageSize)
  return (
    <div className="panel-card min-w-0 overflow-hidden rounded-box" hidden={hidden}>
      <div className="overflow-x-auto">
        <table className="table panel-table">
          <caption className="sr-only">{t('people.caption')}</caption>
          <thead>
            <tr>
              <th>{t('people.name')}</th>
              <th>{t('people.document')}</th>
              <th>{t('people.email')}</th>
              <th>{t('people.role')}</th>
              <th>{t('common.state')}</th>
              <th>
                <span className="sr-only">{t('people.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {pages.items.map((person) => (
              <tr key={person.id}>
                <td>
                  <span className="font-medium">{person.name}</span>
                  {person.id === currentPersonId ? (
                    <span className="mt-1 block max-w-40 whitespace-normal text-xs text-base-content/60">
                      {t('people.cannotDeleteSelf')}
                    </span>
                  ) : null}
                </td>
                <td>{person.identificationDocument}</td>
                <td>{person.email}</td>
                <td>{t(personRoleKey(person))}</td>
                <td>
                  {/* «Invitación pendiente» parte línea si no cabe, para que Eliminar no se salga a 1280 px. */}
                  <span className="whitespace-normal">
                    <PersonState person={person} />
                  </span>
                  <InvitationDelivery person={person} />
                </td>
                <td>
                  <div className="flex gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      aria-label={t('people.editPerson', { name: person.name })}
                      onClick={() => onEdit(person)}
                    >
                      {t('common.edit')}
                    </Button>
                    {person.id !== currentPersonId ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        type="button"
                        className="text-error"
                        aria-label={t('people.deletePerson', { name: person.name })}
                        onClick={() => onDelete(person)}
                      >
                        {t('common.delete')}
                      </Button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AdminListPages
        pages={pages}
        range="people.range"
        navigation="people.pages"
        className="border-t border-base-content/4 px-5 py-3"
      />
    </div>
  )
}

function InvitationDelivery({ person }: { person: Person }): React.JSX.Element | null {
  const t = useAdminText()
  const retry = useAdminStore((state) => state.retryPersonInvitation)
  const refresh = useAdminStore((state) => state.refreshPersonInvitation)
  const inFlight = useAdminStore((state) => state.invitationsInFlight.includes(person.id))
  const [error, setError] = useState<AdminError | ''>('')
  const status = person.invitationDeliveryStatus
  if (person.state !== 'invited' || status === undefined) return null

  const checking = status === 'sending' || (status === 'sent' && person.invitationExpired === false)
  const action = checking ? 'refresh' : status === 'sent' ? 'renew' : 'retry'
  async function updateDelivery(): Promise<void> {
    setError('')
    const result = await (checking ? refresh(person.id) : retry(person.id))
    if (!result.ok) setError(result.error)
  }

  return (
    <div className="flex flex-col items-start gap-1 whitespace-normal">
      <span className={status === 'failed' ? 'text-sm text-error' : 'text-sm'} role="status">
        {t(`people.delivery.${status}`)}
        {person.invitationExpired ? (
          <>
            <br />
            {t('people.delivery.expired')}
          </>
        ) : null}
      </span>
      {status !== 'sent' || person.invitationExpired !== undefined ? (
        <Button
          variant="ghost"
          size="xs"
          type="button"
          aria-label={t(`people.delivery.${action}For`, { name: person.name })}
          disabled={inFlight}
          onClick={() => void updateDelivery()}
        >
          {t(`people.delivery.${action}`)}
        </Button>
      ) : null}
      <FormError message={error} />
    </div>
  )
}
