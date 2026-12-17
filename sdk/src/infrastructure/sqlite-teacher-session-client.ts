import type {
  StoredCheckInReceipt,
  StoredStudentAttendance,
  StoredTeacherSession,
  TeacherSessionRepository,
  TeacherSessionState,
} from '../domain/teacher-session-repository'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'

type TeacherSessionResponse = Pick<Response, 'status' | 'json'>

export type TeacherSessionFetch = (
  path: string,
  init: RequestInit,
) => Promise<TeacherSessionResponse>

type SqliteTeacherSessionClientInput = {
  readonly fetch: TeacherSessionFetch
  readonly readApiUrl: () => string | undefined
  readonly readServiceToken?: () => string | undefined
  readonly timeoutMs?: number
}

const sessionStates = new Set(['scheduled', 'open', 'closed', 'cancelled'])
const attendanceStatuses = new Set(['pending', 'present', 'late', 'absent'])

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isTextOrNull(value: unknown): boolean {
  return typeof value === 'string' || value === null
}

function isAttendance(value: unknown): boolean {
  return (
    isObject(value) &&
    typeof value.studentId === 'string' &&
    typeof value.name === 'string' &&
    typeof value.status === 'string' &&
    attendanceStatuses.has(value.status) &&
    isTextOrNull(value.checkedInAt) &&
    isTextOrNull(value.updatedBy) &&
    isTextOrNull(value.updatedAt) &&
    isTextOrNull(value.reason)
  )
}

function isStoredStudentAttendance(
  value: unknown,
): value is StoredStudentAttendance {
  return (
    isObject(value) &&
    typeof value.sessionId === 'string' &&
    value.sessionId.length > 0 &&
    typeof value.startsAt === 'string' &&
    /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value.startsAt) &&
    Number.isFinite(Date.parse(value.startsAt)) &&
    isTextOrNull(value.checkedInAt) &&
    typeof value.status === 'string' &&
    attendanceStatuses.has(value.status)
  )
}

function isStoredSession(value: unknown): value is StoredTeacherSession {
  if (
    !isObject(value) ||
    !isObject(value.session) ||
    typeof value.revision !== 'number' ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 1 ||
    (value.openedAt !== null && !Number.isSafeInteger(value.openedAt)) ||
    !Array.isArray(value.records) ||
    !value.records.every(isAttendance)
  ) {
    return false
  }
  const session = value.session
  return (
    typeof session.id === 'string' &&
    typeof session.courseId === 'string' &&
    typeof session.courseName === 'string' &&
    typeof session.startsAt === 'string' &&
    typeof session.endsAt === 'string' &&
    typeof session.room === 'string' &&
    typeof session.state === 'string' &&
    sessionStates.has(session.state) &&
    typeof session.lateMinutes === 'number' &&
    Number.isFinite(session.lateMinutes)
  )
}

function unavailable(reason: string, cause?: unknown) {
  return new AppError(
    'PERSISTENCE',
    'El servicio de asistencia no está disponible.',
    cause,
    reason,
  )
}

export function createSqliteTeacherSessionClient(
  input: SqliteTeacherSessionClientInput,
): TeacherSessionRepository {
  const timeoutMs = input.timeoutMs ?? 5000

  async function request<T>(
    path: string,
    init: RequestInit,
    readResponse: (response: TeacherSessionResponse) => Promise<Result<T>>,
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
      return err(
        new AppError(
          'CONFIGURATION',
          'El servicio de asistencia no está disponible.',
          undefined,
          'SQLITE_API_URL_INVALID',
        ),
      )
    }
    const base = url.href.replace(/\/+$/, '')
    try {
      const headers = new Headers(init.headers)
      const token = input.readServiceToken?.()?.trim()
      if (token) headers.set('Authorization', `Bearer ${token}`)
      const response = await input.fetch(`${base}/teacher-sessions/${path}`, {
        ...init,
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      })
      return await readResponse(response)
    } catch (cause) {
      return err(unavailable('SQLITE_API_REQUEST_FAILED', cause))
    }
  }

  async function readSession(
    response: TeacherSessionResponse,
    foundSession: (stored: StoredTeacherSession) => boolean,
  ): Promise<Result<StoredTeacherSession>> {
    if (response.status !== 200) {
      return err(unavailable('SQLITE_API_RESPONSE_FAILED', response.status))
    }
    const body: unknown = await response.json()
    if (!isStoredSession(body) || !foundSession(body)) {
      return err(unavailable('SQLITE_API_INVALID_RESPONSE'))
    }
    return ok(body)
  }

  return {
    cancelOpening(sessionId, generation) {
      return request<boolean>(
        `${encodeURIComponent(sessionId)}/cancel-opening`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ generation }),
        },
        async (response) => {
          if (response.status !== 200)
            return err(
              unavailable('SQLITE_API_RESPONSE_FAILED', response.status),
            )
          const body: unknown = await response.json()
          return isObject(body) && typeof body.cancelled === 'boolean'
            ? ok(body.cancelled)
            : err(unavailable('SQLITE_API_INVALID_RESPONSE'))
        },
      )
    },
    findById(sessionId) {
      // Estos valores no pueden identificar una sesión del servicio.
      if (['open', 'states', '.', '..'].includes(sessionId)) {
        return Promise.resolve(ok(null))
      }
      return request<StoredTeacherSession | null>(
        encodeURIComponent(sessionId),
        { method: 'GET' },
        async (response) =>
          response.status === 404
            ? ok(null)
            : readSession(response, ({ session }) => session.id === sessionId),
      )
    },

    listSessionStates(openOnly = false) {
      return request<readonly TeacherSessionState[]>(
        openOnly ? 'states?state=open' : 'states',
        { method: 'GET' },
        async (response) => {
          if (response.status !== 200) {
            return err(
              unavailable('SQLITE_API_RESPONSE_FAILED', response.status),
            )
          }
          const body: unknown = await response.json()
          if (
            !Array.isArray(body) ||
            !body.every(
              (value: unknown) =>
                isObject(value) &&
                typeof value.sessionId === 'string' &&
                typeof value.state === 'string' &&
                sessionStates.has(value.state) &&
                (!openOnly || value.state === 'open') &&
                (value.openedAt === null ||
                  Number.isSafeInteger(value.openedAt)) &&
                (value.closedAt == null ||
                  Number.isSafeInteger(value.closedAt)),
            )
          ) {
            return err(unavailable('SQLITE_API_INVALID_RESPONSE'))
          }
          return ok(body as TeacherSessionState[])
        },
      )
    },

    findFirstOpen(courseId) {
      return request<StoredTeacherSession | null>(
        courseId === undefined
          ? 'open'
          : `open?${new URLSearchParams({ courseId })}`,
        { method: 'GET' },
        async (response) => {
          if (response.status !== 200) {
            return err(
              unavailable('SQLITE_API_RESPONSE_FAILED', response.status),
            )
          }
          const body: unknown = await response.json()
          if (body === null) {
            return ok(null)
          }
          if (!isStoredSession(body) || body.session.state !== 'open') {
            return err(unavailable('SQLITE_API_INVALID_RESPONSE'))
          }
          return ok(body)
        },
      )
    },

    listAttendancesForStudent({ studentId }) {
      const query = new URLSearchParams({ studentId })
      return request<readonly StoredStudentAttendance[]>(
        `attendances/by-student?${query}`,
        { method: 'GET' },
        async (response) => {
          if (response.status !== 200) {
            return err(
              unavailable('SQLITE_API_RESPONSE_FAILED', response.status),
            )
          }
          const body: unknown = await response.json()
          if (!Array.isArray(body) || !body.every(isStoredStudentAttendance)) {
            return err(unavailable('SQLITE_API_INVALID_RESPONSE'))
          }
          return ok(body)
        },
      )
    },

    findCheckInReceipt(lookup) {
      return request<StoredCheckInReceipt | null>(
        'check-in-receipts/lookup',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(lookup),
        },
        async (response) => {
          if (response.status !== 200) {
            return err(
              unavailable('SQLITE_API_RESPONSE_FAILED', response.status),
            )
          }
          const body: unknown = await response.json()
          if (body === null) return ok(null)
          if (
            !isObject(body) ||
            (body.status !== 'present' && body.status !== 'late') ||
            typeof body.checkedInAt !== 'string' ||
            typeof body.updatedAt !== 'string' ||
            typeof body.sessionId !== 'string' ||
            typeof body.startsAt !== 'string' ||
            (lookup.sessionId !== undefined &&
              body.sessionId !== lookup.sessionId)
          ) {
            return err(unavailable('SQLITE_API_INVALID_RESPONSE'))
          }
          return ok({
            status: body.status,
            checkedInAt: body.checkedInAt,
            updatedAt: body.updatedAt,
            sessionId: body.sessionId,
            startsAt: body.startsAt,
          })
        },
      )
    },

    save(snapshot) {
      return request<StoredTeacherSession | 'stale-revision'>(
        encodeURIComponent(snapshot.session.id),
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(snapshot),
        },
        async (response) =>
          response.status === 409
            ? ok('stale-revision')
            : readSession(
                response,
                ({ session }) => session.id === snapshot.session.id,
              ),
      )
    },
  }
}
