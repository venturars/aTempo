import type { BrowserContext } from '@playwright/test'
import type { StudentAttendance } from '../../web/src/student/history/studentAttendancesApi'
import type { ClassEntry } from '../../web/src/student/studentExample'

export const exampleHistory: ClassEntry[] = [
  { date: '2026-11-10', arrival: '08:57', status: 'presente' },
  { date: '2026-11-09', arrival: '09:16', status: 'tarde' },
  { date: '2026-11-07', arrival: null, status: 'justificado' },
  { date: '2026-11-06', arrival: null, status: 'ausente' },
  { date: '2026-11-05', arrival: '09:02', status: 'presente' },
  { date: '2026-11-03', arrival: '08:59', status: 'presente' },
  { date: '2026-11-02', arrival: '09:13', status: 'tarde' }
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

export async function mockStudentAttendances(
  context: BrowserContext,
  attendances = exampleAttendances
): Promise<void> {
  await context.route(/\/api\/students\/me\/attendances$/, async (route) => {
    await route.fulfill({ json: attendances })
  })
}
