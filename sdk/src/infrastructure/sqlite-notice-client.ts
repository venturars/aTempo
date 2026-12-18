import type { ClassNotice } from '../domain/class-notice'
import type { ClassNoticeRepository } from '../domain/class-notice-repository'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'
import type { TeacherSessionFetch } from './sqlite-teacher-session-client'

type NoticeResponse = Awaited<ReturnType<TeacherSessionFetch>>

type SqliteNoticeClientInput = {
  readonly fetch: TeacherSessionFetch
  readonly readApiUrl: () => string | undefined
  readonly readServiceToken: () => string | undefined
  readonly timeoutMs?: number
}

type Connection = { readonly baseUrl: string; readonly token: string }

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isTextOrNull(value: unknown): value is string | null {
  return typeof value === 'string' || value === null
}

// Copia solo los campos del aviso: lo demás que responda el servicio no sigue adelante.
function readNotice(value: unknown): ClassNotice | null {
  if (!isObject(value)) {
    return null
  }
  const { id, courseId, studentId, kind, date, arrivalTime, reason } = value
  const { createdAt } = value
  if (
    typeof id !== 'string' ||
    typeof courseId !== 'string' ||
    typeof studentId !== 'string' ||
    (kind !== 'late' && kind !== 'absence') ||
    typeof date !== 'string' ||
    !isTextOrNull(arrivalTime) ||
    !isTextOrNull(reason) ||
    typeof createdAt !== 'string'
  ) {
    return null
  }
  return {
    id,
    courseId,
    studentId,
    kind,
    date,
    arrivalTime,
    reason,
    createdAt,
  }
}

function unavailable(
  code: 'CONFIGURATION' | 'PERSISTENCE',
  reason: string,
  cause?: unknown,
) {
  return new AppError(
    code,
    'El servicio de avisos no está disponible.',
    cause,
    reason,
  )
}

function invalidResponse() {
  return unavailable('PERSISTENCE', 'SQLITE_API_INVALID_RESPONSE')
}

export function createSqliteNoticeClient(
  input: SqliteNoticeClientInput,
): ClassNoticeRepository {
  const timeoutMs = input.timeoutMs ?? 5000

  function readConnection(): Result<Connection> {
    const url = URL.parse(input.readApiUrl()?.trim() ?? '')
    if (
      url === null ||
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.username !== '' ||
      url.password !== '' ||
      url.search !== '' ||
      url.hash !== ''
    ) {
      return err(unavailable('CONFIGURATION', 'SQLITE_API_URL_INVALID'))
    }
    const token = input.readServiceToken()?.trim()
    if (!token) {
      return err(unavailable('CONFIGURATION', 'SQLITE_SERVICE_TOKEN_MISSING'))
    }
    return ok({ baseUrl: url.href.replace(/\/+$/, ''), token })
  }

  async function request<T>(
    path: string,
    init: { readonly method: 'GET' | 'POST'; readonly body?: string },
    readResponse: (response: NoticeResponse) => Promise<Result<T>>,
  ): Promise<Result<T>> {
    const connection = readConnection()
    if (!connection.ok) {
      return connection
    }
    const { baseUrl, token } = connection.value
    try {
      const response = await input.fetch(`${baseUrl}/student-notices${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.body !== undefined && {
            'Content-Type': 'application/json',
          }),
        },
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      })
      // Un 401 es un fallo entre servicios, no de la sesión de la persona.
      if (response.status === 401) {
        return err(unavailable('PERSISTENCE', 'SQLITE_SERVICE_TOKEN_REJECTED'))
      }
      return await readResponse(response)
    } catch (cause) {
      return err(unavailable('PERSISTENCE', 'SQLITE_API_REQUEST_FAILED', cause))
    }
  }

  async function readNoticeList(
    response: NoticeResponse,
    wasAskedFor: (notice: ClassNotice) => boolean,
  ): Promise<Result<readonly ClassNotice[]>> {
    if (response.status !== 200) {
      return err(
        unavailable(
          'PERSISTENCE',
          'SQLITE_API_RESPONSE_FAILED',
          response.status,
        ),
      )
    }
    const body: unknown = await response.json()
    if (!Array.isArray(body)) {
      return err(invalidResponse())
    }
    const notices: ClassNotice[] = []
    for (const item of body) {
      const notice = readNotice(item)
      if (notice === null || !wasAskedFor(notice)) {
        return err(invalidResponse())
      }
      notices.push(notice)
    }
    return ok(notices)
  }

  return {
    add(notice) {
      return request(
        '',
        { method: 'POST', body: JSON.stringify(notice) },
        async (response) => {
          if (response.status !== 200 && response.status !== 201) {
            return err(
              unavailable(
                'PERSISTENCE',
                'SQLITE_API_RESPONSE_FAILED',
                response.status,
              ),
            )
          }
          const stored = readNotice(await response.json())
          if (stored === null || stored.id !== notice.id) {
            return err(invalidResponse())
          }
          return ok({ notice: stored, created: response.status === 201 })
        },
      )
    },

    listByCourse(courseId) {
      const query = new URLSearchParams({ courseId })
      return request(`?${query}`, { method: 'GET' }, (response) =>
        readNoticeList(response, (notice) => notice.courseId === courseId),
      )
    },

    // El alumno va en el cuerpo para que no aparezca en la URL.
    listByStudent(studentId) {
      return request(
        '/lookup',
        { method: 'POST', body: JSON.stringify({ studentId }) },
        (response) =>
          readNoticeList(response, (notice) => notice.studentId === studentId),
      )
    },
  }
}
