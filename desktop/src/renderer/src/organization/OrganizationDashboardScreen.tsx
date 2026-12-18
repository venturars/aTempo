import { Link } from '@tanstack/react-router'
import { Alert, Badge, buttonClassName, usePagination } from 'atempo-ui'
import { formatDateRange, formatNumber } from '../lang/format'
import type { TextKey } from '../lang/messages'
import { useText } from '../lang/useText'
import { PagedListFooter } from '../navigation/PagedListFooter'
import { pageSize } from '../navigation/pageSize'
import { useSessionStore } from '../session/sessionStore'
import {
  organizationExample,
  type CourseMetric,
  type OrganizationDashboard,
  type PendingKind,
  type ReviewStudent
} from './organizationExample'
import {
  OrganizationDashboardFailure,
  OrganizationDashboardLoading,
  OrganizationDashboardNoAccess
} from './OrganizationDashboardStatus'
import { useOrganizationDashboard } from './useOrganizationDashboard'

const upcomingAreas: TextKey[] = [
  'organization.navigation.areas.coursesAndCalendar',
  'organization.navigation.areas.students',
  'organization.navigation.areas.teachers',
  'organization.navigation.areas.games',
  'organization.navigation.areas.settings'
]

const pendingTexts: Record<PendingKind, { label: TextKey; description: TextKey }> = {
  justifications: {
    label: 'organization.pending.justifications.label',
    description: 'organization.pending.justifications.description'
  },
  corrections: {
    label: 'organization.pending.corrections.label',
    description: 'organization.pending.corrections.description'
  },
  openSessions: {
    label: 'organization.pending.openSessions.label',
    description: 'organization.pending.openSessions.description'
  }
}

function periodLabel(period: OrganizationDashboard['period']): string {
  const from = new Date(`${period.from}T00:00:00`)
  const to = new Date(`${period.to}T00:00:00`)
  return formatDateRange(from, to, { day: 'numeric', month: 'long', year: 'numeric' })
}

// La demo aislada (sin Auth0) pinta el ejemplo; con Auth0 solo pinta lo que responde el router.
export function OrganizationDashboardScreen(): React.JSX.Element {
  const authConfigured = useSessionStore((state) => state.authConfigured)
  const profile = useSessionStore((state) => state.profile)
  const canOpenAdministration = useSessionStore((state) => state.canOpenAdministration)

  if (authConfigured === false) {
    return <OrganizationDashboardView model={organizationExample} prototype />
  }
  if (authConfigured === true && profile !== null && canOpenAdministration) {
    return <RouterOrganizationDashboard />
  }
  return <OrganizationDashboardNoAccess />
}

function RouterOrganizationDashboard(): React.JSX.Element {
  const { state, retry } = useOrganizationDashboard()
  if (state.kind === 'loading') return <OrganizationDashboardLoading />
  if (state.kind === 'error') return <OrganizationDashboardFailure onRetry={retry} />
  if (state.kind === 'forbidden') return <OrganizationDashboardNoAccess />
  return <OrganizationDashboardView model={state.dashboard} administrationLink />
}

type DashboardViewProps = {
  model: OrganizationDashboard
  prototype?: boolean
  administrationLink?: boolean
}

function OrganizationDashboardView({
  model,
  prototype = false,
  administrationLink = false
}: DashboardViewProps): React.JSX.Element {
  const t = useText()
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[220px_minmax(0,1fr)]">
      <OrganizationNavigation organization={model.organization} />
      <div className="min-w-0">
        <OrganizationHeader model={model} administrationLink={administrationLink} />
        <main className="mx-auto flex max-w-[1440px] flex-col gap-6 p-5 md:p-8">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h1 className="text-2xl font-semibold">{t('organization.summary')}</h1>
            {prototype ? (
              <Badge as="p" variant="ghost" className="h-auto py-2 text-meta">
                {t('organization.prototypeBadge')}
              </Badge>
            ) : null}
          </div>
          {model.provisional ? (
            <Alert role="alert" variant="soft" tone="warning">
              <span>{t('organization.provisionalNotice')}</span>
            </Alert>
          ) : null}
          <ReviewSummary model={model} />
          <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <CourseOverview model={model} />
            <ReviewStudents model={model} />
          </div>
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <PendingOverview model={model} />
            <DataQuality model={model} />
          </div>
          <p className="text-meta text-base-content/60">{t('organization.footnote')}</p>
        </main>
      </div>
    </div>
  )
}

function OrganizationNavigation({ organization }: { organization: string }): React.JSX.Element {
  const t = useText()
  return (
    <aside className="flex flex-col gap-3 bg-base-100 p-5 lg:min-h-screen lg:gap-6 lg:p-6">
      <div className="flex items-center gap-3">
        <span
          className="flex size-9 items-center justify-center rounded-xl bg-primary font-semibold text-primary-content"
          aria-hidden="true"
        >
          a
        </span>
        <p className="text-xl font-semibold">aTempo</p>
      </div>
      <div className="hidden border-b border-base-300 pb-5 lg:block">
        <p className="text-xs font-medium uppercase text-base-content/60">
          {t('organization.navigation.yourOrganization')}
        </p>
        <p className="mt-2 text-sm font-medium">{organization}</p>
      </div>
      <nav aria-label={t('organization.navigation.label')}>
        <ul className="grid grid-cols-2 gap-x-2 gap-y-1 lg:flex lg:flex-col lg:gap-3">
          <li>
            <span
              aria-current="page"
              className="flex items-center gap-3 rounded-field bg-primary/10 px-2 py-1 text-sm font-medium text-primary lg:px-3 lg:py-3"
            >
              <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
              {t('organization.summary')}
            </span>
          </li>
          {upcomingAreas.map((area) => (
            <li key={area} className="flex flex-col gap-1 rounded-field px-2 py-1 lg:px-3 lg:py-3">
              <span className="text-sm text-base-content/70">{t(area)}</span>
              <span className="hidden text-xs text-base-content/50 lg:block">
                {t('organization.navigation.comingSoon')}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-2 px-2 text-xs text-base-content/50 lg:hidden">
          {t('organization.navigation.moreAreasSoon')}
        </p>
      </nav>
    </aside>
  )
}

function OrganizationHeader({
  model,
  administrationLink
}: {
  model: OrganizationDashboard
  administrationLink: boolean
}): React.JSX.Element {
  const t = useText()
  const hasPendingNotices = model.pending.some((item) => item.count > 0)

  return (
    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-base-300 bg-base-100 px-5 py-4 md:px-8">
      <div>
        <p className="font-medium">{model.organization}</p>
        <p className="mt-1 text-meta text-base-content/60">{periodLabel(model.period)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-5">
        {administrationLink ? (
          <Link to="/admin" className={buttonClassName({ variant: 'ghost', size: 'sm' })}>
            {t('organization.backToAdministration')}
          </Link>
        ) : null}
        {hasPendingNotices ? (
          <Badge variant="soft" tone="warning" className="h-auto py-2 text-meta">
            {t('organization.header.pendingNotices')}
          </Badge>
        ) : null}
        <div className="flex items-center gap-3">
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-base-300 text-sm font-medium"
            aria-hidden="true"
          >
            {model.profile.initials}
          </span>
          <div>
            <p className="text-sm font-medium">{model.profile.name}</p>
            <p className="text-meta text-base-content/60">{t(model.profile.role)}</p>
          </div>
        </div>
      </div>
    </header>
  )
}

function ReviewSummary({ model }: { model: OrganizationDashboard }): React.JSX.Element {
  const t = useText()
  return (
    <section aria-labelledby="review-summary" className="card bg-base-100">
      <div className="card-body grid gap-6 p-6 md:grid-cols-[minmax(180px,0.7fr)_minmax(0,1fr)] md:gap-8">
        <div className="stat min-w-0 p-0">
          <h2 id="review-summary" className="stat-title text-sm text-base-content/70">
            {t('organization.review.heading')}
          </h2>
          <p className="stat-value my-2 text-6xl font-medium">{model.reviewStudentCount}</p>
          <p className="text-meta text-base-content/60">{t('organization.review.countedOnce')}</p>
        </div>
        <div className="border-t border-base-300 pt-5 md:border-t-0 md:border-l md:pt-0 md:pl-8">
          <h3 className="text-sm font-medium">{t('organization.review.patternsHeading')}</h3>
          <ul className="mt-4 flex flex-col gap-3 text-sm">
            <li className="flex items-start gap-3">
              <span className="mt-1 size-2 shrink-0 rounded-full bg-error" aria-hidden="true" />
              <span>
                <strong className="font-medium">
                  {t('organization.review.recurringAbsences')}
                </strong>
                <br />
                <span className="text-base-content/70">
                  {t('organization.review.recurringAbsencesRule')}
                </span>
              </span>
            </li>
            <li className="flex items-start gap-3">
              <span className="mt-1 size-2 shrink-0 rounded-full bg-warning" aria-hidden="true" />
              <span>
                <strong className="font-medium">{t('organization.review.recurringDelays')}</strong>
                <br />
                <span className="text-base-content/70">
                  {t('organization.review.recurringDelaysRule')}
                </span>
              </span>
            </li>
          </ul>
          <p className="mt-4 text-meta text-base-content/60">
            {t('organization.review.excusedExcluded')}
          </p>
        </div>
      </div>
    </section>
  )
}

function MetricValue({ metric }: { metric: CourseMetric }): React.JSX.Element {
  const t = useText()
  if (
    metric.base === null ||
    metric.base <= 0 ||
    metric.count === null ||
    metric.percentage === null
  ) {
    return <span className="text-sm text-base-content/60">{t('organization.metric.noData')}</span>
  }
  return (
    <div className="flex flex-col gap-1 tabular-nums">
      <span className="font-medium">
        {t('organization.metric.percentage', {
          value: formatNumber(metric.percentage, { maximumFractionDigits: 1 })
        })}
      </span>
      <span className="text-meta text-base-content/60">
        {t('organization.metric.countOfBase', {
          count: formatNumber(metric.count),
          base: formatNumber(metric.base)
        })}
      </span>
    </div>
  )
}

export function CourseOverview({ model }: { model: OrganizationDashboard }): React.JSX.Element {
  const t = useText()
  const pages = usePagination(model.courses, pageSize)
  return (
    <section aria-labelledby="courses-heading" className="card min-w-0 bg-base-100">
      <div className="card-body gap-4 p-6">
        <div>
          <h2 id="courses-heading" className="text-base font-medium">
            {t('organization.courses.heading')}
          </h2>
          <p className="mt-1 text-meta text-base-content/60">{periodLabel(model.period)}</p>
        </div>
        {model.courses.length === 0 ? (
          <p className="py-6 text-sm text-base-content/70">{t('organization.courses.empty')}</p>
        ) : (
          <div className="min-w-0">
            <div className="overflow-x-auto">
              <table className="table w-full">
                <caption className="sr-only">{t('organization.courses.caption')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('organization.courses.columns.course')}</th>
                    <th scope="col">{t('organization.courses.columns.absences')}</th>
                    <th scope="col">{t('organization.courses.columns.delays')}</th>
                  </tr>
                </thead>
                <tbody>
                  {pages.items.map((course) => (
                    <tr key={course.id}>
                      <th scope="row" className="min-w-36 py-4 font-normal normal-case">
                        <span className="block break-words text-sm font-medium">{course.name}</span>
                        <span className="mt-1 block break-words text-meta text-base-content/60">
                          {course.teacher}
                        </span>
                        {course.provisional ? (
                          <span className="mt-2 block text-meta font-normal text-warning">
                            {t('organization.pendingConfirmation')}
                          </span>
                        ) : null}
                      </th>
                      <td>
                        <MetricValue metric={course.absences} />
                        {course.justifiedAbsences > 0 ? (
                          <span className="mt-1 block whitespace-nowrap text-meta text-base-content/60">
                            {t('organization.courses.justified', {
                              count: course.justifiedAbsences
                            })}
                          </span>
                        ) : null}
                      </td>
                      <td>
                        <MetricValue metric={course.delays} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PagedListFooter
              pages={pages}
              range="organization.courses.range"
              navigation="organization.courses.pages"
              className="pt-3"
            />
          </div>
        )}
        <div className="border-t border-base-300 pt-4 text-meta leading-relaxed text-base-content/60">
          <p>{t('organization.courses.absencesNote')}</p>
          <p className="mt-2">{t('organization.courses.delaysNote')}</p>
        </div>
      </div>
    </section>
  )
}

function StudentRow({ student }: { student: ReviewStudent }): React.JSX.Element {
  const t = useText()
  return (
    <li className="flex gap-3 py-4 first:pt-0 last:pb-0">
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-base-200 text-meta font-medium"
        aria-hidden="true"
      >
        {student.initials}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <h3 className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{student.name}</h3>
        </div>
        <p className="mt-1 break-words text-meta text-base-content/60">{student.course}</p>
        {student.provisional ? (
          <p className="mt-1 text-meta text-warning">{t('organization.pendingConfirmation')}</p>
        ) : null}
        <ul className="mt-2 flex flex-col gap-1">
          {student.patterns.map((pattern) => (
            <li key={pattern.kind} className="flex items-center gap-2 text-meta">
              <span
                className={`size-1.5 shrink-0 rounded-full ${pattern.kind === 'absence' ? 'bg-error' : 'bg-warning'}`}
                aria-hidden="true"
              />
              {t(
                pattern.kind === 'absence'
                  ? 'organization.students.absencePattern'
                  : 'organization.students.delayPattern',
                { count: pattern.count, sessions: pattern.sessions }
              )}
            </li>
          ))}
        </ul>
      </div>
    </li>
  )
}

export function ReviewStudents({ model }: { model: OrganizationDashboard }): React.JSX.Element {
  const t = useText()
  const pages = usePagination(model.students, pageSize)
  return (
    <section aria-labelledby="students-heading" className="card min-w-0 bg-base-100">
      <div className="card-body gap-5 p-6">
        <div>
          <h2 id="students-heading" className="text-base font-medium">
            {t('organization.students.heading')}
          </h2>
        </div>
        {model.students.length === 0 ? (
          <p className="py-6 text-sm text-base-content/70">{t('organization.students.empty')}</p>
        ) : (
          <>
            <ul className="divide-y divide-base-300">
              {pages.items.map((student) => (
                <StudentRow key={student.id} student={student} />
              ))}
            </ul>
            <PagedListFooter
              pages={pages}
              range="organization.students.range"
              navigation="organization.students.pages"
              className="border-t border-base-300 pt-4"
            />
          </>
        )}
      </div>
    </section>
  )
}

const pendingColumns: Record<number, string> = {
  1: '',
  2: 'sm:grid-cols-2',
  3: 'sm:grid-cols-3'
}

function PendingOverview({ model }: { model: OrganizationDashboard }): React.JSX.Element {
  const t = useText()
  const countsReviewItems = model.pending.some(
    (item) => item.kind === 'justifications' || item.kind === 'corrections'
  )
  return (
    <section aria-labelledby="pending-heading" className="card min-w-0 bg-base-100">
      <div className="card-body gap-5 p-6">
        <h2 id="pending-heading" className="text-base font-medium">
          {t('organization.pending.heading')}
        </h2>
        <ul className={`grid gap-4 ${pendingColumns[model.pending.length] ?? 'sm:grid-cols-3'}`}>
          {model.pending.map((item) => (
            <li key={item.kind} className="border-l-2 border-base-300 pl-3">
              <p className="text-2xl font-medium tabular-nums">{item.count}</p>
              <p className="mt-2 text-sm font-medium">{t(pendingTexts[item.kind].label)}</p>
              <p className="mt-1 text-meta text-base-content/60">
                {t(pendingTexts[item.kind].description)}
              </p>
            </li>
          ))}
        </ul>
        {countsReviewItems ? null : (
          <p className="text-meta text-base-content/60">{t('organization.pending.notCounted')}</p>
        )}
      </div>
    </section>
  )
}

function DataQuality({ model }: { model: OrganizationDashboard }): React.JSX.Element {
  const t = useText()
  return (
    <section aria-labelledby="quality-heading" className="card bg-base-100">
      <div className="card-body gap-3 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="quality-heading" className="text-base font-medium">
            {t('organization.quality.heading')}
          </h2>
        </div>
        {model.quality.map((note) => (
          <p key={note.key} className="text-meta leading-relaxed text-base-content/70">
            {t(note.key, note.values)}
          </p>
        ))}
      </div>
    </section>
  )
}
