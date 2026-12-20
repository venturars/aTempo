export const demoNoticesCourseId = 'course-ai-engineering'

export type CourseNotice = {
  id: string
  courseName: string
  studentId: string
  studentName: string
  kind: 'late' | 'absence'
  date: string
  arrivalTime: string | null
  reason: string | null
  createdAt: string
}

type CourseNoticesResult =
  | { kind: 'ready'; notices: CourseNotice[] }
  | { kind: 'signed-out' }
  | { kind: 'forbidden' }
  | { kind: 'error' }

function isCourseNotice(value: unknown): value is CourseNotice {
  if (typeof value !== 'object' || value === null) return false
  const { id, courseName, studentId, studentName, kind, date, arrivalTime, reason, createdAt } =
    value as Record<string, unknown>
  return (
    typeof id === 'string' &&
    typeof courseName === 'string' &&
    typeof studentId === 'string' &&
    typeof studentName === 'string' &&
    typeof date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    ((kind === 'late' && typeof arrivalTime === 'string') ||
      (kind === 'absence' && arrivalTime === null)) &&
    (reason === null || typeof reason === 'string') &&
    typeof createdAt === 'string' &&
    !Number.isNaN(Date.parse(createdAt))
  )
}

// El servidor los devuelve por fecha de clase y, dentro de cada día, el último recibido primero.
export async function listCourseNotices(courseId: string): Promise<CourseNoticesResult> {
  try {
    const response = await window.api.router.request({
      method: 'GET',
      path: `/courses/${encodeURIComponent(courseId)}/notices`
    })
    if (response.kind === 'no-response') return { kind: 'error' }
    if (response.status === 401) return { kind: 'signed-out' }
    // Otro profesor o un administrador no ven los avisos de esta clase: reintentar no lo cambia.
    if (response.status === 403) return { kind: 'forbidden' }
    const { body } = response
    if (response.status !== 200 || !Array.isArray(body) || !body.every(isCourseNotice)) {
      return { kind: 'error' }
    }
    return { kind: 'ready', notices: body }
  } catch {
    return { kind: 'error' }
  }
}
