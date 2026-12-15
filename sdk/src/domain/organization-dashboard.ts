import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'
import type {
  OperationalAttendance,
  OperationalAttendanceStatus,
  OperationalSession,
  OperationalSessionWithAttendances,
} from './operational-session-repository'
import type { Organization } from './organization'
import type { Person } from './person'
import { planningTeacherIds, type PlanningCourse } from './planning'
import { isStudent } from './roles'
import type { DateOnly } from './scalars'

export type CourseMetric = {
  count: number | null
  base: number | null
  percentage: number | null
}

export type OrganizationCourse = {
  id: string
  name: string
  teacher: string
  absences: CourseMetric
  justifiedAbsences: number
  delays: CourseMetric
  provisional: boolean
}

export type AttendancePattern = {
  kind: 'absence' | 'delay'
  count: number
  sessions: number
}

export type ReviewStudent = {
  id: string
  name: string
  initials: string
  course: string
  patterns: AttendancePattern[]
  provisional: boolean
}

export type PendingKind = 'justifications' | 'corrections' | 'openSessions'

export type QualityNote = {
  key:
    | 'organization.quality.noClosedSessions'
    | 'organization.quality.closedSessionsOnly'
    | 'organization.quality.missingRecords'
    | 'organization.quality.unknownBase'
  values?: Record<string, string | number>
}

export type OrganizationDashboard = {
  organization: string
  period: { from: string; to: string }
  profile: {
    name: string
    initials: string
    role: 'organization.roles.administration'
  }
  reviewStudentCount: number
  provisional: boolean
  courses: OrganizationCourse[]
  students: ReviewStudent[]
  pending: { kind: PendingKind; count: number }[]
  quality: QualityNote[]
}

type CourseSessions = {
  readonly course: PlanningCourse
  // Solo sesiones cerradas, de la más reciente a la más antigua.
  readonly closedSessions: readonly OperationalSessionWithAttendances[]
}

const patternRules = [
  { kind: 'absence', window: 5, minimum: 3, matches: isAbsence },
  { kind: 'delay', window: 6, minimum: 4, matches: isDelay },
] as const

export function parseTimeZone(value: string): Result<string> {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return ok(value)
  } catch (cause) {
    return err(
      new AppError('VALIDATION', 'La zona horaria no es válida.', cause),
    )
  }
}

export function isSessionInMonth(input: {
  session: OperationalSession
  today: DateOnly
  timeZone: string
}): boolean {
  const date = dateInTimeZone(input.session.startsAt, input.timeZone)
  return date.slice(0, 7) === input.today.slice(0, 7)
}

export function composeOrganizationDashboard(input: {
  organization: Organization
  profile: Person
  people: readonly Person[]
  courses: readonly PlanningCourse[]
  sessions: readonly OperationalSessionWithAttendances[]
  today: DateOnly
  timeZone: string
}): OrganizationDashboard {
  const courses = [...input.courses].sort((first, second) =>
    compareNames(first.name, second.name),
  )
  const courseIds = new Set<string>(courses.map((course) => course.id))
  const monthSessions = input.sessions.filter(
    ({ session }) =>
      courseIds.has(session.courseId) &&
      isSessionInMonth({
        session,
        today: input.today,
        timeZone: input.timeZone,
      }),
  )
  const closedSessions = monthSessions
    .filter(({ session }) => session.status === 'closed')
    .sort(compareNewestFirst)
  const unclosedCount = monthSessions.length - closedSessions.length
  const coursesWithSessions = courses.map((course) => ({
    course,
    closedSessions: closedSessions.filter(
      ({ session }) => session.courseId === course.id,
    ),
  }))
  const peopleById = new Map<string, Person>(
    input.people.map((person) => [person.id, person]),
  )
  const summaries = coursesWithSessions.map((courseSessions) =>
    summarizeCourse(courseSessions, peopleById),
  )
  const students = listStudentsToReview(input.people, coursesWithSessions)

  return {
    organization: input.organization.name,
    period: monthPeriod(input.today),
    profile: {
      name: fullName(input.profile),
      initials: initials(input.profile),
      role: 'organization.roles.administration',
    },
    reviewStudentCount: students.length,
    provisional: false,
    courses: summaries,
    students,
    pending: [{ kind: 'openSessions', count: unclosedCount }],
    quality: describeQuality({
      closedSessions,
      unclosedCount,
      courses: summaries,
    }),
  }
}

function dateInTimeZone(instant: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(instant))
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

function monthPeriod(today: DateOnly): { from: string; to: string } {
  const month = today.slice(0, 7)
  const [year, monthNumber] = month.split('-').map(Number)
  // El día 0 del mes siguiente es el último de este.
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${lastDay}` }
}

function compareNames(first: string, second: string): number {
  return first.localeCompare(second, 'es')
}

function compareNewestFirst(
  first: OperationalSessionWithAttendances,
  second: OperationalSessionWithAttendances,
): number {
  return (
    Date.parse(second.session.startsAt) - Date.parse(first.session.startsAt)
  )
}

function fullName(person: Person): string {
  return `${person.firstName} ${person.lastName}`
}

function initials(person: Person): string {
  const [first] = person.firstName
  const [last] = person.lastName
  return `${first}${last}`.toLocaleUpperCase('es')
}

function isAbsence(status: OperationalAttendanceStatus): boolean {
  return status === 'absent' || status === 'notified_absence'
}

function isDelay(status: OperationalAttendanceStatus): boolean {
  return status === 'present_late'
}

function isArrival(status: OperationalAttendanceStatus): boolean {
  return status === 'present' || status === 'present_late'
}

function hasMissingRecords({
  session,
  attendances,
}: OperationalSessionWithAttendances): boolean {
  return (
    session.expectedCount !== null && attendances.length < session.expectedCount
  )
}

function summarizeCourse(
  { course, closedSessions }: CourseSessions,
  peopleById: ReadonlyMap<string, Person>,
): OrganizationCourse {
  const teachers = planningTeacherIds(course).flatMap((teacherId) => {
    const teacher = peopleById.get(teacherId)
    return teacher ? [fullName(teacher)] : []
  })

  return {
    id: course.id,
    name: course.name,
    teacher: teachers.join(', '),
    absences: measureAbsences(closedSessions),
    justifiedAbsences: 0,
    delays: measureDelays(closedSessions),
    provisional: false,
  }
}

function courseMetric(count: number, base: number): CourseMetric {
  const percentage = base > 0 ? Math.round((count * 1000) / base) / 10 : null
  return { count, base, percentage }
}

function measureAbsences(
  closedSessions: readonly OperationalSessionWithAttendances[],
): CourseMetric {
  const unknownBase = closedSessions.some(
    (closed) =>
      closed.session.expectedCount === null || hasMissingRecords(closed),
  )
  if (unknownBase) return { count: null, base: null, percentage: null }

  let count = 0
  let base = 0
  for (const { session, attendances } of closedSessions) {
    count += attendances.filter(({ status }) => isAbsence(status)).length
    base += Math.max(session.expectedCount ?? 0, attendances.length)
  }
  return courseMetric(count, base)
}

function measureDelays(
  closedSessions: readonly OperationalSessionWithAttendances[],
): CourseMetric {
  const attendances = closedSessions.flatMap((closed) => closed.attendances)
  const count = attendances.filter(({ status }) => isDelay(status)).length
  const base = attendances.filter(({ status }) => isArrival(status)).length
  return courseMetric(count, base)
}

function detectPatterns(
  newestFirst: readonly OperationalAttendance[],
): AttendancePattern[] {
  return patternRules.flatMap(({ kind, window, minimum, matches }) => {
    const recent = newestFirst.slice(0, window)
    const count = recent.filter(({ status }) => matches(status)).length
    return count >= minimum ? [{ kind, count, sessions: recent.length }] : []
  })
}

function reviewStudent(
  student: Person,
  courses: readonly CourseSessions[],
): ReviewStudent | null {
  const detections = courses.flatMap(({ course, closedSessions }) => {
    const attendances = closedSessions.flatMap((closed) =>
      closed.attendances.filter(({ studentId }) => studentId === student.id),
    )
    const patterns = detectPatterns(attendances)
    return patterns.length ? [{ courseName: course.name, patterns }] : []
  })
  if (!detections.length) return null

  const detected = detections.flatMap(({ patterns }) => patterns)
  const patterns = patternRules.flatMap(({ kind }) => {
    const [highest] = detected
      .filter((pattern) => pattern.kind === kind)
      .sort((first, second) => second.count - first.count)
    return highest ? [highest] : []
  })

  return {
    id: student.id,
    name: fullName(student),
    initials: initials(student),
    course: detections.map(({ courseName }) => courseName).join(', '),
    patterns,
    provisional: false,
  }
}

function listStudentsToReview(
  people: readonly Person[],
  courses: readonly CourseSessions[],
): ReviewStudent[] {
  return people
    .filter((person) => isStudent(person.roles))
    .flatMap((student) => reviewStudent(student, courses) ?? [])
    .sort((first, second) => compareNames(first.name, second.name))
}

function describeQuality(input: {
  closedSessions: readonly OperationalSessionWithAttendances[]
  unclosedCount: number
  courses: readonly OrganizationCourse[]
}): QualityNote[] {
  if (!input.closedSessions.length) {
    return [{ key: 'organization.quality.noClosedSessions' }]
  }

  const notes: QualityNote[] = [
    {
      key: 'organization.quality.closedSessionsOnly',
      values: { count: input.unclosedCount },
    },
  ]
  if (input.closedSessions.some(hasMissingRecords)) {
    notes.push({ key: 'organization.quality.missingRecords' })
  }
  const hasUnknownPercentage = input.courses.some(
    ({ absences, delays }) =>
      absences.percentage === null || delays.percentage === null,
  )
  if (hasUnknownPercentage) {
    notes.push({ key: 'organization.quality.unknownBase' })
  }
  return notes
}
