import type { BrowserContext } from '@playwright/test'
import type { ApiPerson } from '../../web/src/shared/apiPerson'
import type { StudentAttendance } from '../../web/src/student/history/studentAttendancesApi'
import type { ClassEntry } from '../../web/src/student/studentExample'

export function activeStudentPerson(email: string, firstName: string, lastName: string): ApiPerson {
  return {
    id: `person-${firstName.toLowerCase()}`,
    organization_id: 'org-student-test',
    first_name: firstName,
    last_name: lastName,
    email,
    identification_document: '12345678Z',
    birth_date: null,
    phone: null,
    roles: ['student'],
    invitation_status: 'active'
  }
}

export const exampleHistory: ClassEntry[] = [
  { date: '2026-11-10', arrival: '08:57', status: 'presente' },
  { date: '2026-11-09', arrival: '09:16', status: 'tarde' },
  { date: '2026-11-07', arrival: null, status: 'justificado' },
  { date: '2026-11-06', arrival: null, status: 'ausente' },
  { date: '2026-11-05', arrival: '09:02', status: 'presente' },
  { date: '2026-11-03', arrival: '08:59', status: 'presente' },
  { date: '2026-11-02', arrival: '09:13', status: 'tarde' }
]

export const mixedTimestampHistory: StudentAttendance[] = [
  {
    sessionId: 'legacy',
    date: '2026-11-11',
    checkedInAt: '2026-11-11 08:42:00+01:00',
    status: 'present'
  },
  { sessionId: 'iso', date: '2026-11-10', checkedInAt: '2026-11-10T23:59:00Z', status: 'late' },
  { sessionId: 'no-time', date: '2026-11-09', checkedInAt: null, status: 'absent' }
]

export const invalidAttendanceTimestamps = [
  '2026-11-11T25:42:00+01:00',
  '2026-02-30 08:42:00+01:00',
  '2026-11-11 08:42:00+01:00 extra'
]

const savedStatus: Record<ClassEntry['status'], StudentAttendance['status']> = {
  presente: 'present',
  tarde: 'late',
  ausente: 'absent',
  justificado: 'absent'
}

const exampleAttendances: StudentAttendance[] = exampleHistory.map(({ date, arrival, status }) => ({
  sessionId: `session-${date}`,
  date,
  checkedInAt: arrival === null ? null : `${date}T${arrival}:00+01:00`,
  status: savedStatus[status]
}))

export function paginationHistory(): StudentAttendance[] {
  return Array.from({ length: 25 }, (_, index) => {
    const day = 25 - index
    const date = `2026-10-${String(day).padStart(2, '0')}`
    const status = (['present', 'late', 'absent', 'present'] as const)[(day - 1) % 4]
    return {
      sessionId: `session-${date}`,
      date,
      checkedInAt: status === 'absent' ? null : `${date}T09:05:00+02:00`,
      status
    }
  })
}

export function studentHistoryHeaders(email = 'ada.lopez@clase.test'): Record<string, string> {
  return { 'X-Atempo-Student-Email': encodeURIComponent(email.trim().toLowerCase()) }
}

export async function mockStudentAttendances(
  context: BrowserContext,
  attendances = exampleAttendances
): Promise<void> {
  await context.route(/\/api\/students\/me\/attendances$/, async (route) => {
    await route.fulfill({ json: attendances, headers: studentHistoryHeaders() })
  })
}
