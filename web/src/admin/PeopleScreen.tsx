import { useState } from 'react'
import { useAdminStore, type Person } from './adminStore'
import { PersonForm } from './PersonForm'
import { DeleteConfirmation } from './DeleteConfirmation'
import { useAdminMessages, useAdminText, type AdminMessage } from './adminText'
import { PageHeading, PersonState, personRoleKey } from './adminUi'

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
      {creating || editing ? null : (
        <div className="panel-card min-w-0 overflow-x-auto rounded-box">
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
            {people
              .filter((person) => person.organizationId === organization.id)
              .map((person) => (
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
                        onClick={() => {
                          setCreating(false)
                          setEditing(person)
                          setNotice([])
                        }}
                      >
                        {t('common.edit')}
                      </button>
                      {person.id !== currentPersonId ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm text-error"
                          aria-label={t('people.deletePerson', { name: person.name })}
                          onClick={() => setDeleting(person)}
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
      )}
    </>
  )
}
