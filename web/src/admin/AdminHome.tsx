import { Link } from '@tanstack/react-router'
import { useAdminStore } from './adminStore'
import { useAdminText } from './adminText'
import { PageHeading } from './adminUi'
import { buttonClassName } from 'atempo-ui'

export function AdminHome(): React.JSX.Element {
  const { organization, people, courses, sessions, currentPersonId } = useAdminStore()
  const t = useAdminText()
  const currentPerson = people.find((person) => person.id === currentPersonId)
  const localPeople = people.filter((person) => person.organizationId === organization.id)
  const pending = localPeople.filter((person) => person.state === 'invited').length

  return (
    <>
      <PageHeading
        title={t('home.greeting', { name: currentPerson?.name.split(' ')[0] ?? '' })}
        description={t('home.intro', { organization: organization.name })}
      />
      <div className="grid grid-cols-3 gap-6 py-2">
        {[
          [t('home.people'), localPeople.length],
          [
            t('home.courses'),
            courses.filter((course) => course.organizationId === organization.id).length
          ],
          [
            t('home.sessions'),
            sessions.filter((session) => session.organizationId === organization.id).length
          ]
        ].map(([label, value]) => (
          <div key={label} className="flex flex-col gap-1">
            <p className="text-3xl font-semibold">{value}</p>
            <p className="text-sm text-base-content/60">{label}</p>
          </div>
        ))}
      </div>
      <section className="flex flex-col gap-5">
        <div>
          <h2 className="text-lg font-semibold">{t('home.prepareTitle')}</h2>
          <p className="mt-2 text-base-content/60">{t('home.prepareText')}</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link className={buttonClassName({ tone: 'primary' })} to="/admin/people">
            {t('home.managePeople')}
          </Link>
          <Link className={buttonClassName()} to="/admin/courses">
            {t('home.seeCourses')}
          </Link>
        </div>
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t('home.invitationsTitle')}</h2>
        <p className="text-base-content/65">{t('home.pendingInvitations', { count: pending })}</p>
      </section>
    </>
  )
}
