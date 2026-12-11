export type StudentAttendance = {
  sessionId: string
  date: string
  checkedInAt: string | null
  status: 'present' | 'late' | 'absent'
}

type StudentAttendancesResult =
  { kind: 'ready'; attendances: StudentAttendance[] } | { kind: 'signed-out' } | { kind: 'error' }

function isAttendanceTimestamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) &&
    Number.isFinite(Date.parse(value))
  )
}

function isStudentAttendance(value: unknown): value is StudentAttendance {
  if (typeof value !== 'object' || value === null) return false
  const { sessionId, date, checkedInAt, status } = value as Record<string, unknown>
  return (
    typeof sessionId === 'string' &&
    typeof date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    (checkedInAt === null || isAttendanceTimestamp(checkedInAt)) &&
    (status === 'present' || status === 'late' || status === 'absent')
  )
}

export async function listStudentAttendances(): Promise<StudentAttendancesResult> {
  try {
    const response = await window.api.router.request({
      method: 'GET',
      path: '/students/me/attendances'
    })
    if (response.kind === 'no-response') return { kind: 'error' }
    if (response.status === 401) return { kind: 'signed-out' }
    const { body } = response
    if (response.status !== 200 || !Array.isArray(body) || !body.every(isStudentAttendance)) {
      return { kind: 'error' }
    }
    return { kind: 'ready', attendances: body }
  } catch {
    return { kind: 'error' }
  }
}
