import { useCallback, useEffect, useMemo } from 'react'
import { Alert, Button, Spinner } from 'atempo-ui'
import { useText } from '../lang/useText'
import type { CourseStats } from './courseStats'
import { useCourseStatsStore } from './courseStatsStore'
import { usePanelStore } from './panelStore'
import { AttendanceTable, StatsSectionTabs } from './StatsView'
import { buildCourseTrendInput, type TrendScope } from './trends'
import { TrendsView } from './TrendsView'

function ConnectedTrends({
  stats,
  onSignedOut
}: {
  stats: CourseStats
  onSignedOut: () => void
}): React.JSX.Element {
  const studentKeys = useMemo(() => stats.students.map(({ id }) => id), [stats])
  // Tendencias usa todo el histórico: el filtro de fechas no se aplica.
  const buildInput = useCallback(
    (target: { scope: TrendScope; student?: string }) =>
      buildCourseTrendInput(
        target.scope === 'class'
          ? { scope: 'class' }
          : { scope: 'student', student: target.student ?? '' },
        stats
      ),
    [stats]
  )
  return (
    <TrendsView
      students={stats.students}
      studentKeys={studentKeys}
      buildInput={buildInput}
      onSignedOut={onSignedOut}
    />
  )
}

export function ConnectedStatsView({
  onSignedOut
}: {
  onSignedOut: () => void
}): React.JSX.Element {
  const t = useText()
  const load = useCourseStatsStore((state) => state.load)
  const error = useCourseStatsStore((state) => state.error)
  const courses = useCourseStatsStore((state) => state.courses)
  const courseId = useCourseStatsStore((state) => state.courseId)
  const stats = useCourseStatsStore((state) => state.stats)
  const loadStats = useCourseStatsStore((state) => state.loadStats)
  const selectCourse = useCourseStatsStore((state) => state.selectCourse)
  const openStudent = usePanelStore((state) => state.openStatsStudent)
  const section = usePanelStore((state) => state.statsSection)

  useEffect(() => {
    void loadStats()
  }, [loadStats])

  useEffect(() => {
    if (load === 'signedOut') onSignedOut()
  }, [load, onSignedOut])

  return (
    <div className="flex flex-col gap-5">
      <StatsSectionTabs />
      {courseId !== null ? (
        <label className="flex items-center gap-2 text-sm">
          <span>{t('stats.course')}</span>
          <select
            className="select select-sm"
            value={courseId}
            onChange={(event) => void selectCourse(event.target.value)}
          >
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {load === 'loading' || load === 'signedOut' ? (
        <section className="card bg-base-100 shadow-sm">
          <div className="card-body items-center">
            <Spinner label={t('stats.loading')} />
          </div>
        </section>
      ) : null}
      {load === 'failed' && error !== null ? (
        <>
          <Alert role="alert" tone="error" variant="soft">
            <span>{t(error)}</span>
          </Alert>
          <Button type="button" className="w-fit" onClick={() => void loadStats()}>
            {t('stats.retry')}
          </Button>
        </>
      ) : null}
      {load === 'empty' ? (
        <section className="card bg-base-100 shadow-sm">
          <div className="card-body">
            <p role="status" className="text-sm text-base-content/60">
              {t('stats.noCourses')}
            </p>
          </div>
        </section>
      ) : null}
      {load === 'ready' && stats !== null ? (
        section === 'table' ? (
          <AttendanceTable key={courseId} stats={stats} onOpenStudent={openStudent} />
        ) : (
          <ConnectedTrends key={courseId} stats={stats} onSignedOut={onSignedOut} />
        )
      ) : null}
    </div>
  )
}
