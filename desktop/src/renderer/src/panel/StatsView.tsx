import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { Badge, Button } from 'atempo-ui'
import { formatTime } from '../lang/format'
import { useText } from '../lang/useText'
import { MobileAttendance } from './MobileAttendance'
import { AttendanceStatus } from './AttendanceStatus'
import {
  buildDemoCourseStats,
  getStudentStats,
  listSessionDates,
  sharesDate,
  type CourseStats,
  type StatsSession
} from './courseStats'
import { Avatar } from './avatar'
import { DateFilter } from './DateFilter'
import { markBadge, markLabel } from './marks'
import { RecognitionAward } from './RecognitionAward'
import { usePanelStore, type StatsSection } from './panelStore'
import { TrendsView } from './TrendsView'
import { course, percentLabel, sessionDate, sessionDateLabel, sessionShortWeekday } from './roster'

type Selection = { studentId: string; sessionId: string }

// La tabla de la demo y la conectada son la misma: cambia de dónde sale `stats`.
export function AttendanceTable({
  stats,
  onOpenStudent
}: {
  stats: CourseStats
  onOpenStudent: (studentId: string) => void
}): React.JSX.Element {
  const t = useText()
  const available = listSessionDates(stats)
  const savedDates = usePanelStore((state) => state.statsDates)
  const setDates = usePanelStore((state) => state.setStatsDates)
  const savedScroll = usePanelStore((state) => state.statsScroll)
  const setScroll = usePanelStore((state) => state.setStatsScroll)
  const dates = savedDates ?? available
  const [overflow, setOverflow] = useState({ left: false, right: false })
  const [focusedCell, setFocusedCell] = useState(0)
  const scroll = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = scroll.current
    if (!element) return
    element.scrollLeft = savedScroll
    const update = (): void =>
      setOverflow({
        left: element.scrollLeft > 1,
        right: element.scrollLeft + element.clientWidth < element.scrollWidth - 1
      })
    update()
    element.addEventListener('scroll', update)
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => {
      element.removeEventListener('scroll', update)
      observer.disconnect()
    }
  }, [savedScroll, dates.length])
  const [selected, setSelected] = useState<Selection | null>(null)
  const [timeTip, setTimeTip] = useState<{ text: string; top: number; left: number } | null>(null)
  const visible = stats.sessions.filter((session) => dates.includes(session.date))
  const listed = visible.filter((session) => session.held || session.open)
  const records = stats.students.map((student) => ({
    ...student,
    ...getStudentStats(stats, student.id, dates)
  }))
  const heldCount = visible.filter((session) => session.held).length
  const complete = records.filter((person) => heldCount > 0 && person.recorded === heldCount)
  const awards = [
    {
      title: t('stats.awards.neverAbsent.title'),
      icon: 'trophy' as const,
      description: t('stats.awards.neverAbsent.description'),
      people: complete.filter((person) => person.attended === heldCount)
    },
    {
      title: t('stats.awards.alwaysOnTime.title'),
      icon: 'clock' as const,
      description: t('stats.awards.alwaysOnTime.description'),
      people: complete.filter(
        (person) => person.attended > 0 && person.punctual === person.attended
      )
    }
  ]
  const selectedStudent = stats.students.find((student) => student.id === selected?.studentId)
  const selectedSession = stats.sessions.find((session) => session.id === selected?.sessionId)

  const selectedRow =
    selectedStudent && selectedSession ? selectedSession.rows[selectedStudent.id] : undefined

  function sessionLabel(session: StatsSession): string {
    const date = sessionDateLabel(session.date)
    return sharesDate(stats, session) ? `${date} ${formatTime(session.time)}` : date
  }

  function moveCellFocus(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    const columns = visible.length
    const last = records.length * columns - 1
    const rowStart = Math.floor(index / columns) * columns
    let next: number
    if (event.key === 'ArrowRight') next = Math.min(index + 1, rowStart + columns - 1)
    else if (event.key === 'ArrowLeft') next = Math.max(index - 1, rowStart)
    else if (event.key === 'ArrowDown') next = Math.min(index + columns, last)
    else if (event.key === 'ArrowUp') next = Math.max(index - columns, 0)
    else if (event.key === 'Home') next = event.ctrlKey ? 0 : rowStart
    else if (event.key === 'End') next = event.ctrlKey ? last : rowStart + columns - 1
    else return
    event.preventDefault()
    setFocusedCell(next)
    scroll.current?.querySelectorAll<HTMLButtonElement>('.attendance-cell')[next]?.focus()
  }

  function showTime(event: MouseEvent<HTMLButtonElement>, time: string): void {
    const rect = event.currentTarget.getBoundingClientRect()
    setTimeTip({ text: time, top: rect.top - 6, left: rect.left + rect.width / 2 })
  }

  return (
    <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="flex min-w-0 flex-col gap-5">
        <section className="card overflow-hidden bg-base-100 shadow-sm">
          <div className="card-body gap-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h2 className="text-lg font-medium">{stats.courseName}</h2>
              <DateFilter
                dates={dates}
                available={available}
                onChange={(next) => {
                  setDates(next)
                  setFocusedCell(0)
                  setSelected(null)
                }}
              />
            </div>
            <div className="desktop-attendance-legend flex flex-wrap gap-x-4 gap-y-2 text-sm">
              {(['presente', 'retraso', 'ausente', 'cancelada'] as const).map((mark) => (
                <span key={mark} className="inline-flex items-center gap-2">
                  <AttendanceStatus mark={mark} />
                  {markLabel(mark)}
                </span>
              ))}
            </div>
          </div>
          {listed.length > 0 ? (
            <MobileAttendance
              key={dates.join(',')}
              students={records}
              sessions={listed}
              sessionLabel={sessionLabel}
              onOpenStudent={onOpenStudent}
            />
          ) : null}
          {visible.length > 0 ? (
            <div className="attendance-grid desktop-attendance-grid border-t border-base-content/4">
              <div
                className="attendance-scroll"
                ref={scroll}
                role="region"
                aria-label={t('stats.grid.label')}
                tabIndex={0}
                onScroll={(event) => setScroll(event.currentTarget.scrollLeft)}
              >
                <table className="table attendance-table">
                  <caption className="sr-only">{t('stats.grid.caption')}</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="attendance-name">
                        {t('stats.grid.student')}
                      </th>
                      {visible.map((session) => (
                        <th
                          key={session.id}
                          scope="col"
                          className={`attendance-date ${session.cancelled ? 'cancelled-column' : ''}`}
                        >
                          <span className="block font-medium normal-case tracking-normal">
                            {sessionShortWeekday(session.date)}
                          </span>
                          <span className="block font-medium normal-case tracking-normal tabular-nums text-base-content">
                            {sessionDate(session.date).getDate()}
                          </span>
                          {sharesDate(stats, session) ? (
                            <span className="block font-normal normal-case tracking-normal tabular-nums">
                              {formatTime(session.time)}
                            </span>
                          ) : null}
                        </th>
                      ))}
                      <th scope="col" className="attendance-total">
                        {t('stats.grid.attendance')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((person, personIndex) => (
                      <tr key={person.id} className="attendance-row">
                        <th scope="row" className="attendance-name">
                          <button
                            type="button"
                            aria-label={person.name}
                            className="block w-full cursor-pointer truncate border-0 bg-transparent p-0 text-left text-sm font-medium normal-case tracking-normal text-base-content"
                            onClick={() => onOpenStudent(person.id)}
                          >
                            {person.name}
                          </button>
                        </th>
                        {visible.map((session, sessionIndex) => {
                          const row = session.rows[person.id]
                          const mark = session.cancelled
                            ? 'cancelada'
                            : (row?.mark ?? 'sin-registro')
                          const status = session.cancelled
                            ? t('stats.cancelled')
                            : row
                              ? markLabel(row.mark)
                              : t('stats.noRecord')
                          const arrival = row && row.time !== '—' ? formatTime(row.time) : null
                          const cell = {
                            name: person.name,
                            date: sessionLabel(session),
                            status
                          }
                          const title =
                            arrival === null
                              ? t('stats.grid.cellLabel', cell)
                              : t('stats.grid.cellLabelWithTime', { ...cell, time: arrival })
                          const time = arrival ?? t('stats.noEntry')
                          return (
                            <td
                              key={session.id}
                              className={`attendance-day ${session.cancelled ? 'cancelled-column' : ''}`}
                            >
                              <button
                                type="button"
                                className="attendance-cell"
                                aria-label={title}
                                tabIndex={
                                  focusedCell === personIndex * visible.length + sessionIndex
                                    ? 0
                                    : -1
                                }
                                onKeyDown={(event) =>
                                  moveCellFocus(event, personIndex * visible.length + sessionIndex)
                                }
                                onFocus={() =>
                                  setFocusedCell(personIndex * visible.length + sessionIndex)
                                }
                                onMouseEnter={(event) => showTime(event, time)}
                                onMouseLeave={() => setTimeTip(null)}
                                onClick={() =>
                                  setSelected({ studentId: person.id, sessionId: session.id })
                                }
                              >
                                <AttendanceStatus mark={mark} />
                              </button>
                            </td>
                          )
                        })}
                        <td className="attendance-total tabular-nums text-base-content/50">
                          <span>
                            {person.percent === null ? '—' : percentLabel(person.percent)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {overflow.left || overflow.right ? (
                <div className="flex justify-end gap-2 border-t border-base-content/4 px-4 py-3">
                  <Button
                    type="button"
                    size="sm"
                    aria-label={t('stats.grid.previousSessions')}
                    disabled={!overflow.left}
                    onClick={() => scroll.current?.scrollBy({ left: -168 })}
                  >
                    ←
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    aria-label={t('stats.grid.nextSessions')}
                    disabled={!overflow.right}
                    onClick={() => scroll.current?.scrollBy({ left: 168 })}
                  >
                    →
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
          {stats.students.length === 0 ? (
            <p
              role="status"
              className="border-t border-base-content/4 px-5 py-4 text-sm text-base-content/60"
            >
              {t('stats.noStudents')}
            </p>
          ) : null}
          {heldCount === 0 && !visible.some((session) => session.open) ? (
            <p
              role="status"
              className="border-t border-base-content/4 px-5 py-4 text-sm text-base-content/60"
            >
              {t('stats.noSessions')}
            </p>
          ) : null}
        </section>
        {selectedStudent && selectedSession ? (
          <div
            className="flex items-center justify-between gap-4 rounded-box bg-base-100 px-5 py-3 shadow-sm"
            role="status"
          >
            <div className="flex min-w-0 items-center gap-3">
              <Avatar name={selectedStudent.name} />
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {selectedStudent.name} · {sessionLabel(selectedSession)}
                </p>
                <p className="text-sm text-base-content/60">
                  {selectedRow && selectedRow.time !== '—'
                    ? t('stats.entry', { time: formatTime(selectedRow.time) })
                    : t('stats.noEntry')}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <Badge
                {...markBadge[
                  selectedSession.cancelled ? 'cancelada' : (selectedRow?.mark ?? 'sin-registro')
                ]}
              >
                {selectedSession.cancelled
                  ? t('stats.cancelled')
                  : selectedRow
                    ? markLabel(selectedRow.mark)
                    : t('stats.noRecord')}
              </Badge>
              <Button type="button" size="sm" onClick={() => setSelected(null)}>
                {t('common.close')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
      <section aria-labelledby="awards-title" className="flex flex-col gap-4">
        <h2 id="awards-title" className="text-lg font-medium">
          {t('stats.awards.title')}
        </h2>
        <div className="grid gap-4">
          {awards.map((award) => (
            <RecognitionAward
              key={award.title}
              title={award.title}
              kind={award.icon}
              description={award.description}
              people={award.people}
              onSelect={onOpenStudent}
            />
          ))}
        </div>
      </section>
      {timeTip !== null
        ? createPortal(
            <span
              className="teacher-panel tip popover-in pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full px-2.5 py-1 text-sm font-medium tabular-nums"
              style={{ top: timeTip.top, left: timeTip.left }}
            >
              {timeTip.text}
            </span>,
            document.body
          )
        : null}
    </div>
  )
}

function DemoAttendanceTable(): React.JSX.Element {
  const sessionMarks = usePanelStore((state) => state.sessionMarks)
  const openStudent = usePanelStore((state) => state.openStudent)
  return (
    <AttendanceTable
      stats={buildDemoCourseStats(course.name, sessionMarks)}
      onOpenStudent={openStudent}
    />
  )
}

export function StatsSectionTabs(): React.JSX.Element {
  const t = useText()
  const section = usePanelStore((state) => state.statsSection)
  const setSection = usePanelStore((state) => state.setStatsSection)
  const sections: StatsSection[] = ['table', 'trends']
  return (
    <div role="tablist" aria-label={t('trends.sections.label')} className="tabs tabs-box w-fit">
      {sections.map((option) => (
        <button
          key={option}
          type="button"
          role="tab"
          aria-selected={section === option}
          className={`tab ${section === option ? 'tab-active' : ''}`}
          onClick={() => setSection(option)}
        >
          {t(`trends.sections.${option}`)}
        </button>
      ))}
    </div>
  )
}

export function StatsView(): React.JSX.Element {
  const section = usePanelStore((state) => state.statsSection)
  return (
    <div className="flex flex-col gap-5">
      <StatsSectionTabs />
      {section === 'table' ? <DemoAttendanceTable /> : <TrendsView />}
    </div>
  )
}
