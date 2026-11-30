import { useState } from 'react'
import { usePagination } from 'atempo-ui'
import { pageSize } from '../shared/pageSize'
import { useAdminStore, type Person } from './adminStore'
import { PersonForm } from './PersonForm'
import { DeleteConfirmation } from './DeleteConfirmation'
import { useAdminMessages, useAdminText, type AdminMessage } from './adminText'
import { AdminListPages, PageHeading, PersonState, personRoleKey } from './adminUi'

export function PeopleScreen(): React.JSX.Element {
  const people = useAdminStore((state) => state.people)
  const organization = useAdminStore((state) => state.organization)
  const [creating, setCreating] = useState(false)
  const [notice, setNotice] = useState<AdminMessage[]>([])
  const [editing, setEditing] = useState<Person | null>(null)
  const [deleting, setDeleting] = useState<Person | null>(null)
  const { courses, currentPersonId, deletePerson } = useAdminStore()
  const t = useAdminText()
  const messages = useAdminMessages()
  const members = people.filter((person) => person.organizationId === organization.id)

  return (
    <>
      <PageHeading title={t('people.title')} description={t('people.description')}>
        {!creating && !editing ? (
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => {
              setNotice([])
              setCreating(true)
            }}
          >
            {t('people.invite')}
          </button>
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
      {/* Oculta y no desmontada: así conserva la página en la que estabas al editar o invitar. */}
      <PeopleTable
        hidden={creating || editing !== null}
        people={members}
        currentPersonId={currentPersonId}
        onEdit={(person) => {
          setCreating(false)
          setEditing(person)
          setNotice([])
        }}
        onDelete={setDeleting}
      />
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
                  <PersonState person={person} />
                </td>
                <td>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={t('people.editPerson', { name: person.name })}
                      onClick={() => onEdit(person)}
                    >
                      {t('common.edit')}
                    </button>
                    {person.id !== currentPersonId ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm text-error"
                        aria-label={t('people.deletePerson', { name: person.name })}
                        onClick={() => onDelete(person)}
                      >
                        {t('common.delete')}
                      </button>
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
