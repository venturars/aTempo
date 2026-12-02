import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useAdminStore } from './adminStore'
import { SessionForm } from './SessionForm'
import { DeleteConfirmation } from './DeleteConfirmation'
import { useAdminDate, useAdminText } from './adminText'
import { PageHeading, PersonState } from './adminUi'
import { Button, textLinkClassName } from 'atempo-ui'

export function SessionDetails({
  sessionId,
  courseId,
  readOnly = false
}: {
  sessionId: string
  courseId?: string
  readOnly?: boolean
}): React.JSX.Element {
  const { sessions, courses, people, currentPersonId, organization, deleteSession } =
    useAdminStore()
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const navigate = useNavigate()
  const t = useAdminText()
  const formatDate = useAdminDate()
  const session = sessions.find(
    (item) => item.id === sessionId && item.organizationId === organization.id
  )
  const course = courses.find(
    (item) => item.id === session?.courseId && item.organizationId === organization.id
  )
  if (
    !session ||
    !course ||
    (readOnly && (course.teacherId !== currentPersonId || course.id !== courseId))
  ) {
    return (
      <>
        <PageHeading title={t('session.unavailable')} description={t('session.unavailableText')} />
        <Link
          className={textLinkClassName({}, 'w-fit')}
          to={readOnly ? '/admin/my-classes' : '/admin/courses'}
        >
          {t('common.backToCourses')}
        </Link>
      </>
    )
  }
  const students = people.filter(
    (person) => person.organizationId === organization.id && course.studentIds.includes(person.id)
  )
  const teacher = people.find(
    (person) => person.id === course.teacherId && person.organizationId === organization.id
  )

  return (
    <>
      {readOnly ? (
        <Link
          className={textLinkClassName({}, 'w-fit text-sm')}
          to="/admin/my-classes/$courseId"
          params={{ courseId: course.id }}
        >
          {t('common.backToCourse')}
        </Link>
      ) : (
        <Link
          className={textLinkClassName({}, 'w-fit text-sm')}
          to="/admin/courses/$courseId"
          params={{ courseId: course.id }}
        >
          {t('common.backToCourse')}
        </Link>
      )}
      <PageHeading
        title={course.name}
        description={`${formatDate(session.date)} · ${session.startsAt}–${session.endsAt}`}
      >
        {!readOnly && !editing ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => setEditing(true)}>
              {t('session.edit')}
            </Button>
            <Button
              variant="ghost"
              className="text-error"
              type="button"
              onClick={() => setDeleting(true)}
            >
              {t('session.delete')}
            </Button>
          </div>
        ) : null}
      </PageHeading>
      {editing && !readOnly ? (
        <SessionForm
          key={session.id}
          courseId={course.id}
          session={session}
          onCancel={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      ) : null}
      {deleting && !readOnly ? (
        <DeleteConfirmation
          title={t('session.delete')}
          description={t('session.deleteText', {
            course: course.name,
            date: formatDate(session.date),
            time: `${session.startsAt}–${session.endsAt}`
          })}
          onConfirm={() => deleteSession(session.id)}
          onCancel={() => setDeleting(false)}
          onDeleted={() => {
            void navigate({ to: '/admin/courses/$courseId', params: { courseId: course.id } })
          }}
        />
      ) : null}
      <dl className="flex flex-wrap gap-x-12 gap-y-5">
        <div>
          <dt className="text-sm text-base-content/60">{t('common.teacher')}</dt>
          <dd className="mt-1">
            {teacher?.state === 'invited'
              ? t('common.withPendingInvitation', { name: teacher.name })
              : teacher?.name}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-base-content/60">{t('common.room')}</dt>
          <dd className="mt-1">{session.room}</dd>
        </div>
        <div>
          <dt className="text-sm text-base-content/60">{t('common.state')}</dt>
          <dd className="mt-1">{t('common.scheduled')}</dd>
        </div>
      </dl>
      <section className="flex min-w-0 flex-col gap-4">
        <div>
          <h2 className="text-lg font-semibold">
            {t('session.roster', { count: students.length })}
          </h2>
          <p className="mt-2 text-base-content/60">{t('session.rosterText')}</p>
        </div>
        {students.length === 0 ? (
          <p className="text-base-content/60">{t('session.noStudents')}</p>
        ) : (
          <div className="panel-card min-w-0 overflow-x-auto rounded-box">
            <table className="table panel-table">
              <caption className="sr-only">{t('session.rosterCaption')}</caption>
              <thead>
                <tr>
                  <th>{t('session.student')}</th>
                  <th>{t('session.account')}</th>
                  <th>{t('session.attendance')}</th>
                </tr>
              </thead>
              <tbody>
                {students.map((person) => (
                  <tr key={person.id}>
                    <td className="font-medium">{person.name}</td>
                    <td>
                      <PersonState person={person} />
                    </td>
                    <td>{t('common.pending')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}
