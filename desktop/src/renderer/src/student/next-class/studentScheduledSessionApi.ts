import { isClockTime } from '../../api/isoTime'

export type StudentScheduledSession = {
  date: string
  startsAt: string
  courseName: string
}

type NextScheduledSessionResult =
  | { kind: 'ready'; session: StudentScheduledSession | null }
  | { kind: 'signed-out' }
  | { kind: 'error' }

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function readScheduledSession(value: unknown): StudentScheduledSession | null {
  if (typeof value !== 'object' || value === null || Object.keys(value).length !== 3) return null
  const { date, starts_at, course_name } = value as Record<string, unknown>
  if (
    !isCalendarDate(date) ||
    typeof starts_at !== 'string' ||
    !isClockTime(starts_at) ||
    typeof course_name !== 'string' ||
    course_name.trim() === ''
  ) {
    return null
  }
  return { date, startsAt: starts_at, courseName: course_name }
}

export async function getNextScheduledSession(): Promise<NextScheduledSessionResult> {
  try {
    const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone
    const query = new URLSearchParams({ time_zone: timeZone })
    const response = await window.api.router.request({
      method: 'GET',
      path: `/students/me/next-scheduled-session?${query}`
    })
    if (response.kind === 'no-response') return { kind: 'error' }
    if (response.status === 401) return { kind: 'signed-out' }
    const { body } = response
    if (
      response.status !== 200 ||
      typeof body !== 'object' ||
      body === null ||
      Object.keys(body).length !== 1 ||
      !('session' in body)
    ) {
      return { kind: 'error' }
    }
    if (body.session === null) return { kind: 'ready', session: null }
    const session = readScheduledSession(body.session)
    return session === null ? { kind: 'error' } : { kind: 'ready', session }
  } catch {
    return { kind: 'error' }
  }
}
