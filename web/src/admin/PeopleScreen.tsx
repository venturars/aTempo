import { useState } from 'react'
import { Button, usePagination } from 'atempo-ui'
import { pageSize } from '../shared/pageSize'
import { useAdminStore, type Person } from './adminStore'
import { PersonForm } from './PersonForm'
import { DeleteConfirmation } from './DeleteConfirmation'
import { useAdminMessages, useAdminText, type AdminMessage } from './adminText'
import { AdminListPages, PageHeading, PersonState, personRoleKey } from './adminUi'
import { filterPeople, noPeopleFilters, type PeopleFilters } from './peopleFilters'

export function PeopleScreen(): React.JSX.Element {
  const people = useAdminStore((state) => state.people)
  const organization = useAdminStore((state) => state.organization)
  const [creating, setCreating] = useState(false)
  const [notice, setNotice] = useState<AdminMessage[]>([])
  const [editing, setEditing] = useState<Person | null>(null)
  const [deleting, setDeleting] = useState<Person | null>(null)
  const [filters, setFilters] = useState<PeopleFilters>(noPeopleFilters)
  const { courses, currentPersonId, deletePerson } = useAdminStore()
  const t = useAdminText()
  const messages = useAdminMessages()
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
              setNotice([])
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
          onSaved={(name) => {
            setCreating(false)
            setNotice([{ key: 'people.invited', values: { name } }])
          }}
        />
      ) : null}
      {editing ? (
        <PersonForm
          key={editing.id}
          person={editing}
          onCancel={() => setEditing(null)}
          onSaved={(name) => {
            setEditing(null)
            setNotice([{ key: 'people.updated', values: { name } }])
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
            setNotice([{ key: 'people.deleted' }])
          }}
        />
      ) : null}
      {notice.length > 0 ? (
        <p role="status" className="text-sm text-success">
          {messages(notice)}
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
            setNotice([])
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
