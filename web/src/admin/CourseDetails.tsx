import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { Button, textLinkClassName, usePagination } from 'atempo-ui'
import { pageSize } from '../shared/pageSize'
import { useAdminStore, type ClassSession, type Person } from './adminStore'
import { CourseForm } from './CourseForm'
import { SessionForm } from './SessionForm'
import { DeleteConfirmation } from './DeleteConfirmation'
import { useAdminDate, useAdminMessages, useAdminText, type AdminMessage } from './adminText'
import { AdminListPages, PageHeading, PersonState } from './adminUi'

export function CourseDetails({
  courseId,
  readOnly = false
}: {
  courseId: string
  readOnly?: boolean
}): React.JSX.Element {
  const { courses, sessions, people, currentPersonId, organization } = useAdminStore()
  const [creating, setCreating] = useState(false)
  const [sessionNotice, setSessionNotice] = useState<AdminMessage[]>([])
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const navigate = useNavigate()
  const t = useAdminText()
  const messages = useAdminMessages()
  const deleteCourse = useAdminStore((state) => state.deleteCourse)
  const course = courses.find(
    (item) => item.id === courseId && item.organizationId === organization.id
  )

  if (!course || (readOnly && course.teacherId !== currentPersonId)) {
    return <UnavailableCourse readOnly={readOnly} />
  }

  const teacher = people.find(
    (person) => person.id === course.teacherId && person.organizationId === organization.id
  )
  const students = people.filter(
    (person) => person.organizationId === organization.id && course.studentIds.includes(person.id)
  )
  const courseSessions = sessions
    .filter(
      (session) => session.courseId === course.id && session.organizationId === organization.id
    )
    .sort((a, b) => `${a.date}${a.startsAt}`.localeCompare(`${b.date}${b.startsAt}`))

  return (
    <>
      <Link
        className={textLinkClassName({}, 'w-fit text-sm')}
        to={readOnly ? '/admin/my-classes' : '/admin/courses'}
      >
        {readOnly ? t('common.backToMyClasses') : t('common.backToCourses')}
      </Link>
      <PageHeading
        title={course.name}
        description={t('course.teacherLine', {
          name:
            teacher?.state === 'invited'
              ? t('common.withPendingInvitation', { name: teacher.name })
              : (teacher?.name ?? t('common.unassigned'))
        })}
      >
        {!readOnly && !creating && !editing ? (
          <div className="flex flex-wrap gap-2">
            <Button
              tone="primary"
              type="button"
              onClick={() => {
                setSessionNotice([])
                setCreating(true)
              }}
            >
              {t('course.scheduleSession')}
            </Button>
            <Button type="button" onClick={() => setEditing(true)}>
              {t('course.edit')}
            </Button>
            <Button
              variant="ghost"
              className="text-error"
              type="button"
              onClick={() => setDeleting(true)}
            >
              {t('course.delete')}
            </Button>
          </div>
        ) : null}
      </PageHeading>
      {editing && !readOnly ? (
        <CourseForm
          key={course.id}
          course={course}
          onCancel={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      ) : null}
      {deleting && !readOnly ? (
        <DeleteConfirmation
          title={t('course.delete')}
          description={t('course.deleteText', { name: course.name, count: courseSessions.length })}
          onConfirm={() => deleteCourse(course.id)}
          onCancel={() => setDeleting(false)}
          onDeleted={() => {
            void navigate({ to: '/admin/courses' })
          }}
        />
      ) : null}
      {creating && !readOnly ? (
        <SessionForm
          courseId={course.id}
          onCancel={() => setCreating(false)}
          onRecurringSaved={(result) => {
            setCreating(false)
            setSessionNotice([
              { key: 'recurring.created', values: { count: result.sessions.length } },
              { key: 'recurring.ofMatches', values: { count: result.candidateCount } },
              { key: 'recurring.skipped', values: { count: result.skippedCount } }
            ])
          }}
        />
      ) : null}
      {sessionNotice.length > 0 ? <p role="status">{messages(sessionNotice)}</p> : null}
      <section className="flex min-w-0 flex-col gap-4">
        <h2 className="text-lg font-semibold">{t('course.sessions')}</h2>
        {courseSessions.length === 0 ? (
          <p className="text-base-content/60">{t('course.noSessions')}</p>
        ) : (
          <CourseSessionsTable courseId={course.id} sessions={courseSessions} readOnly={readOnly} />
        )}
      </section>
      <section className="flex min-w-0 flex-col gap-4">
        <h2 className="text-lg font-semibold">
          {t('course.enrolled', { count: students.length })}
        </h2>
        {students.length === 0 ? (
          <p className="text-base-content/60">{t('course.noStudents')}</p>
        ) : (
          <EnrolledStudents students={students} />
        )}
      </section>
    </>
  )
}

export function CourseSessionsTable({
  courseId,
  sessions,
  readOnly
}: {
  courseId: string
  sessions: ClassSession[]
  readOnly: boolean
}): React.JSX.Element {
  const t = useAdminText()
  const formatDate = useAdminDate()
  const pages = usePagination(sessions, pageSize)
  return (
    <div className="panel-card min-w-0 overflow-hidden rounded-box">
      <div className="overflow-x-auto">
        <table className="table panel-table">
          <caption className="sr-only">{t('course.sessionsCaption')}</caption>
          <thead>
            <tr>
              <th>{t('common.date')}</th>
              <th>{t('course.schedule')}</th>
              <th>{t('common.room')}</th>
              <th>{t('common.state')}</th>
            </tr>
          </thead>
          <tbody>
            {pages.items.map((session) => (
              <tr key={session.id}>
                <td className="font-medium">
                  {readOnly ? (
                    <Link
                      className={textLinkClassName({ hover: true })}
                      to="/admin/my-classes/$courseId/$sessionId"
                      params={{
                        courseId,
                        sessionId: session.id
                      }}
                    >
                      {formatDate(session.date)}
                    </Link>
                  ) : (
                    <Link
                      className={textLinkClassName({ hover: true })}
                      to="/admin/sessions/$sessionId"
                      params={{ sessionId: session.id }}
                    >
                      {formatDate(session.date)}
                    </Link>
                  )}
                </td>
                <td>
                  {session.startsAt}–{session.endsAt}
                </td>
                <td>{session.room}</td>
                <td>{t('common.scheduled')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AdminListPages
        pages={pages}
        range="course.sessionsRange"
        navigation="course.sessionsPages"
        className="border-t border-base-content/4 px-5 py-3"
      />
    </div>
  )
}

export function EnrolledStudents({ students }: { students: Person[] }): React.JSX.Element {
  const pages = usePagination(students, pageSize)
  return (
    <>
      <ul className="flex flex-col gap-4">
        {pages.items.map((person) => (
          <li className="flex flex-wrap items-center justify-between gap-2" key={person.id}>
            <span>{person.name}</span>
            <PersonState person={person} />
          </li>
        ))}
      </ul>
      <AdminListPages
        pages={pages}
        range="course.studentsRange"
        navigation="course.studentsPages"
        className="border-t border-base-content/4 pt-3"
      />
    </>
  )
}

function UnavailableCourse({ readOnly }: { readOnly: boolean }): React.JSX.Element {
  const t = useAdminText()
  return (
    <>
      <PageHeading title={t('course.unavailable')} description={t('course.unavailableText')} />
      <Link
        className={textLinkClassName({}, 'w-fit')}
        to={readOnly ? '/admin/my-classes' : '/admin/courses'}
      >
        {readOnly ? t('common.backToMyClasses') : t('common.backToCourses')}
      </Link>
    </>
  )
}
