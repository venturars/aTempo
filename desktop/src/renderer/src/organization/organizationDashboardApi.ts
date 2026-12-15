import { isCalendarDate } from '../api/isoTime'
import type { TextKey } from '../lang/messages'
import type {
  CourseMetric,
  OrganizationCourse,
  OrganizationDashboard,
  PendingKind,
  QualityNote,
  ReviewStudent
} from './organizationExample'

export type OrganizationDashboardResult =
  | { kind: 'ready'; dashboard: OrganizationDashboard }
  | { kind: 'signed-out' }
  | { kind: 'forbidden' }
  | { kind: 'error' }

const administrationRole = 'organization.roles.administration' satisfies TextKey
const pendingKinds = [
  'justifications',
  'corrections',
  'openSessions'
] as const satisfies readonly PendingKind[]
const qualityKeys = [
  'organization.quality.noClosedSessions',
  'organization.quality.closedSessionsOnly',
  'organization.quality.missingRecords',
  'organization.quality.unknownBase'
] as const satisfies readonly TextKey[]

type Shape = Record<string, unknown>

function isShape(value: unknown): value is Shape {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(value: Shape, keys: string[]): boolean {
  const actual = Object.keys(value)
  return actual.length === keys.length && keys.every((key) => actual.includes(key))
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isMetricNumber(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0)
}

function isOneOf<Option extends string>(
  options: readonly Option[],
  value: unknown
): value is Option {
  return options.some((option) => option === value)
}

function readMetric(value: unknown): CourseMetric | null {
  if (!isShape(value) || !hasExactKeys(value, ['count', 'base', 'percentage'])) return null
  const { count, base, percentage } = value
  if (!isMetricNumber(count) || !isMetricNumber(base) || !isMetricNumber(percentage)) return null
  return { count, base, percentage }
}

function readCourse(value: unknown): OrganizationCourse | null {
  if (
    !isShape(value) ||
    !hasExactKeys(value, [
      'id',
      'name',
      'teacher',
      'absences',
      'justifiedAbsences',
      'delays',
      'provisional'
    ])
  ) {
    return null
  }
  const { id, name, teacher, justifiedAbsences, provisional } = value
  const absences = readMetric(value.absences)
  const delays = readMetric(value.delays)
  if (
    !isText(id) ||
    !isText(name) ||
    !isText(teacher) ||
    absences === null ||
    !isCount(justifiedAbsences) ||
    delays === null ||
    typeof provisional !== 'boolean'
  ) {
    return null
  }
  return { id, name, teacher, absences, justifiedAbsences, delays, provisional }
}

function readPattern(value: unknown): ReviewStudent['patterns'][number] | null {
  if (!isShape(value) || !hasExactKeys(value, ['kind', 'count', 'sessions'])) return null
  const { kind, count, sessions } = value
  if (!isOneOf(['absence', 'delay'], kind) || !isCount(count) || !isCount(sessions)) return null
  return { kind, count, sessions }
}

function readStudent(value: unknown): ReviewStudent | null {
  if (
    !isShape(value) ||
    !hasExactKeys(value, ['id', 'name', 'initials', 'course', 'patterns', 'provisional'])
  ) {
    return null
  }
  const { id, name, initials, course, patterns, provisional } = value
  if (
    !isText(id) ||
    !isText(name) ||
    !isText(initials) ||
    !isText(course) ||
    !Array.isArray(patterns) ||
    typeof provisional !== 'boolean'
  ) {
    return null
  }
  const readPatterns = patterns.map(readPattern)
  if (readPatterns.some((pattern) => pattern === null)) return null
  return {
    id,
    name,
    initials,
    course,
    patterns: readPatterns as ReviewStudent['patterns'],
    provisional
  }
}

function readPending(value: unknown): OrganizationDashboard['pending'][number] | null {
  if (!isShape(value) || !hasExactKeys(value, ['kind', 'count'])) return null
  const { kind, count } = value
  if (!isOneOf(pendingKinds, kind) || !isCount(count)) return null
  return { kind, count }
}

function readQualityValues(value: unknown): Record<string, string | number> | null {
  if (!isShape(value)) return null
  const entries = Object.entries(value)
  const allText = entries.every(
    ([, entry]) =>
      typeof entry === 'string' || (typeof entry === 'number' && Number.isFinite(entry))
  )
  return allText ? (value as Record<string, string | number>) : null
}

function readQualityNote(value: unknown): QualityNote | null {
  if (!isShape(value) || !isOneOf(qualityKeys, value.key)) return null
  const { key, values } = value
  if (hasExactKeys(value, ['key'])) return { key }
  if (!hasExactKeys(value, ['key', 'values'])) return null
  const readValues = readQualityValues(values)
  return readValues === null ? null : { key, values: readValues }
}

function readList<Item>(value: unknown, readItem: (item: unknown) => Item | null): Item[] | null {
  if (!Array.isArray(value)) return null
  const items = value.map(readItem)
  return items.some((item) => item === null) ? null : (items as Item[])
}

function readPeriod(value: unknown): OrganizationDashboard['period'] | null {
  if (!isShape(value) || !hasExactKeys(value, ['from', 'to'])) return null
  const { from, to } = value
  return isCalendarDate(from) && isCalendarDate(to) ? { from, to } : null
}

function readProfile(value: unknown): OrganizationDashboard['profile'] | null {
  if (!isShape(value) || !hasExactKeys(value, ['name', 'initials', 'role'])) return null
  const { name, initials, role } = value
  if (!isText(name) || !isText(initials) || role !== administrationRole) return null
  return { name, initials, role }
}

function readOrganizationDashboard(value: unknown): OrganizationDashboard | null {
  if (
    !isShape(value) ||
    !hasExactKeys(value, [
      'organization',
      'period',
      'profile',
      'reviewStudentCount',
      'provisional',
      'courses',
      'students',
      'pending',
      'quality'
    ])
  ) {
    return null
  }
  const { organization, reviewStudentCount, provisional } = value
  const period = readPeriod(value.period)
  const profile = readProfile(value.profile)
  const courses = readList(value.courses, readCourse)
  const students = readList(value.students, readStudent)
  const pending = readList(value.pending, readPending)
  const quality = readList(value.quality, readQualityNote)
  if (
    !isText(organization) ||
    period === null ||
    profile === null ||
    !isCount(reviewStudentCount) ||
    typeof provisional !== 'boolean' ||
    courses === null ||
    students === null ||
    pending === null ||
    quality === null
  ) {
    return null
  }
  return {
    organization,
    period,
    profile,
    reviewStudentCount,
    provisional,
    courses,
    students,
    pending,
    quality
  }
}

export async function getOrganizationDashboard(): Promise<OrganizationDashboardResult> {
  try {
    const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone
    const query = new URLSearchParams({ time_zone: timeZone })
    const response = await window.api.router.request({
      method: 'GET',
      path: `/organization/dashboard?${query}`
    })
    if (response.kind === 'no-response') return { kind: 'error' }
    if (response.status === 401) return { kind: 'signed-out' }
    if (response.status === 403) return { kind: 'forbidden' }
    if (response.status !== 200) return { kind: 'error' }
    const dashboard = readOrganizationDashboard(response.body)
    return dashboard === null ? { kind: 'error' } : { kind: 'ready', dashboard }
  } catch {
    return { kind: 'error' }
  }
}
