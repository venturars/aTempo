import type {
  OperationalAttendance,
  OperationalAttendanceStatus,
  OperationalSession,
  OperationalSessionRepository,
  OperationalSessionStatus,
} from '../domain/operational-session-repository'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'

type OperationalSessionResponse = Pick<Response, 'status' | 'json'>

export type OperationalSessionFetch = (
  url: string,
  init: RequestInit,
) => Promise<OperationalSessionResponse>

type SqliteOperationalSessionClientInput = {
  readonly fetch: OperationalSessionFetch
  readonly readApiUrl: () => string | undefined
  readonly readServiceToken: () => string | undefined
  readonly timeoutMs?: number
}

const sessionStatuses = new Set(['open', 'closing', 'closed'])
const attendanceStatuses = new Set([
  'present',
  'present_late',
  'absent',
  'notified_absence',
])
// La misma forma que exige `api-sqlite` a su credencial.
const bearerToken = /^[A-Za-z0-9._~+/-]+=*$/
// Sin zona horaria, el instante no dice en qué día cae.
const zonedInstant =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSessionId(value: unknown): value is string {
  // `.` y `..` cambiarían la ruta de la petición del detalle.
  return (
    typeof value === 'string' && value !== '' && value !== '.' && value !== '..'
  )
}

function isInstant(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    zonedInstant.test(value) &&
    Number.isFinite(Date.parse(value))
  )
}

function isExpectedCount(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
  )
}

function readSession(value: unknown): OperationalSession | null {
  if (
    !isObject(value) ||
    !isSessionId(value.id) ||
    typeof value.course_id !== 'string' ||
    !isInstant(value.start_at) ||
    typeof value.status !== 'string' ||
    !sessionStatuses.has(value.status) ||
    !isExpectedCount(value.expected_count)
  ) {
    return null
  }
  return {
    id: value.id,
    courseId: value.course_id,
    startsAt: value.start_at,
    status: value.status as OperationalSessionStatus,
    expectedCount: value.expected_count,
  }
}

function readAttendance(
  value: unknown,
  sessionId: string,
): OperationalAttendance | null {
  if (
    !isObject(value) ||
    value.session_id !== sessionId ||
    typeof value.student_id !== 'string' ||
    typeof value.status !== 'string' ||
    !attendanceStatuses.has(value.status)
  ) {
    return null
  }
  return {
    studentId: value.student_id,
    status: value.status as OperationalAttendanceStatus,
  }
}

function unavailable(reason: string, cause?: unknown) {
  return new AppError(
    'PERSISTENCE',
    'El servicio de asistencia no está disponible.',
    cause,
    reason,
  )
}

function misconfigured(reason: string) {
  return new AppError(
    'CONFIGURATION',
    'El servicio de asistencia no está disponible.',
    undefined,
    reason,
  )
}

export function createSqliteOperationalSessionClient(
  input: SqliteOperationalSessionClientInput,
): OperationalSessionRepository {
  const timeoutMs = input.timeoutMs ?? 5000

  async function get<T>(
    path: string,
    readResponse: (response: OperationalSessionResponse) => Promise<Result<T>>,
  ): Promise<Result<T>> {
    const url = URL.parse(input.readApiUrl()?.trim() ?? '')
    if (
      url === null ||
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.username !== '' ||
      url.password !== '' ||
      url.search !== '' ||
      url.hash !== ''
    ) {
      return err(misconfigured('SQLITE_API_URL_INVALID'))
    }
    const token = input.readServiceToken()?.trim() ?? ''
    if (!bearerToken.test(token)) {
      return err(misconfigured('SQLITE_SERVICE_TOKEN_MISSING'))
    }
    const base = url.href.replace(/\/+$/, '')
    try {
      const response = await input.fetch(`${base}${path}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      })
      return await readResponse(response)
    } catch (cause) {
      return err(unavailable('SQLITE_API_REQUEST_FAILED', cause))
    }
  }

  return {
    listSessionsByCourse(courseId) {
      const query = new URLSearchParams({ course_id: courseId })
      return get(`/sessions?${query}`, async (response) => {
        if (response.status !== 200) {
          return err(unavailable('SQLITE_API_RESPONSE_FAILED', response.status))
        }
        const body: unknown = await response.json()
        if (!isObject(body) || !Array.isArray(body.sessions)) {
          return err(unavailable('SQLITE_API_INVALID_RESPONSE'))
        }
        const sessions: OperationalSession[] = []
        for (const item of body.sessions) {
          const session = readSession(item)
          // Una sesión de otro curso podría ser de otra organización.
          if (!session || session.courseId !== courseId) {
            return err(unavailable('SQLITE_API_INVALID_RESPONSE'))
          }
          sessions.push(session)
        }
        return ok(sessions)
      })
    },

    findSessionWithAttendances(sessionId) {
      return get(
        `/sessions/${encodeURIComponent(sessionId)}`,
        async (response) => {
          if (response.status === 404) return ok(null)
          if (response.status !== 200) {
            return err(
              unavailable('SQLITE_API_RESPONSE_FAILED', response.status),
            )
          }
          const body: unknown = await response.json()
          if (!isObject(body) || !Array.isArray(body.attendances)) {
            return err(unavailable('SQLITE_API_INVALID_RESPONSE'))
          }
          const session = readSession(body.session)
          if (!session || session.id !== sessionId) {
            return err(unavailable('SQLITE_API_INVALID_RESPONSE'))
          }
          const attendances: OperationalAttendance[] = []
          for (const item of body.attendances) {
            const attendance = readAttendance(item, sessionId)
            if (!attendance) {
              return err(unavailable('SQLITE_API_INVALID_RESPONSE'))
            }
            attendances.push(attendance)
          }
          return ok({ session, attendances })
        },
      )
    },
  }
}
