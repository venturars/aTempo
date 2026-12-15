import { createSqliteOperationalSessionClient } from './sqlite-operational-session-client'

const courseId = '00000000-0000-4000-8000-0000000000a1'
const sessionId = '00000000-0000-4000-8000-0000000000b1'
const studentId = '00000000-0000-4000-8000-0000000000c1'
const readApiUrl = 'http://api-sqlite.test:3002'
const serviceToken = 'service.token-123'

const sessionBody = {
  id: sessionId,
  course_id: courseId,
  professor_id: '00000000-0000-4000-8000-0000000000d1',
  start_at: '2026-12-02T09:00:00Z',
  end_at: '2026-12-02T11:00:00Z',
  status: 'closed',
  closed_at: '2026-12-02T11:00:00Z',
  late_after_minutes: 10,
  expected_count: 2,
}

const markBody = {
  session_id: sessionId,
  student_id: studentId,
  status: 'absent',
  check_in_method: null,
  checked_in_at: null,
}

type FakeReply = { status?: number; body?: unknown; reject?: unknown }

// Respuesta mínima con la forma de `Response` que usa el cliente.
type FakeResponse = { status: number; json: () => Promise<unknown> }

function fakeFetch(reply: FakeReply) {
  return jest.fn<Promise<FakeResponse>, [string, RequestInit]>(async () => {
    if (reply.reject !== undefined) throw reply.reject
    return {
      status: reply.status ?? 200,
      json: async () => {
        if (reply.body === undefined) throw new SyntaxError('no es JSON')
        return reply.body
      },
    }
  })
}

function clientWith(
  fetch: ReturnType<typeof fakeFetch>,
  overrides: {
    readApiUrl?: () => string | undefined
    readServiceToken?: () => string | undefined
  } = {},
) {
  return createSqliteOperationalSessionClient({
    fetch,
    readApiUrl: overrides.readApiUrl ?? (() => readApiUrl),
    readServiceToken: overrides.readServiceToken ?? (() => serviceToken),
  })
}

describe('createSqliteOperationalSessionClient', () => {
  describe('listSessionsByCourse', () => {
    it('reads the sessions of the course with the service token and no redirects', async () => {
      const fetch = fakeFetch({ body: { sessions: [sessionBody] } })

      const result = await clientWith(fetch).listSessionsByCourse(courseId)

      expect(fetch).toHaveBeenCalledTimes(1)
      const [url, init] = fetch.mock.calls[0]
      expect(url).toBe(`${readApiUrl}/sessions?course_id=${courseId}`)
      expect(init.method).toBe('GET')
      expect(init.redirect).toBe('error')
      expect(init.headers).toEqual({ Authorization: `Bearer ${serviceToken}` })
      expect(init.signal).toBeDefined()
      expect(result).toEqual({
        ok: true,
        value: [
          {
            id: sessionId,
            courseId,
            startsAt: '2026-12-02T09:00:00Z',
            status: 'closed',
            expectedCount: 2,
          },
        ],
      })
    })

    it('keeps a null expected_count as unknown', async () => {
      const fetch = fakeFetch({
        body: { sessions: [{ ...sessionBody, expected_count: null }] },
      })

      const result = await clientWith(fetch).listSessionsByCourse(courseId)

      expect(result.ok && result.value[0].expectedCount).toBeNull()
    })

    it('rejects a session that belongs to another course', async () => {
      const fetch = fakeFetch({
        body: {
          sessions: [
            {
              ...sessionBody,
              course_id: '00000000-0000-4000-8000-0000000000e1',
            },
          ],
        },
      })

      const result = await clientWith(fetch).listSessionsByCourse(courseId)

      expect(result.ok ? null : result.error.reason).toBe(
        'SQLITE_API_INVALID_RESPONSE',
      )
    })

    it('answers a non-200 status as a response failure', async () => {
      const fetch = fakeFetch({
        status: 503,
        body: { error: 'database unavailable' },
      })

      const result = await clientWith(fetch).listSessionsByCourse(courseId)

      expect(result.ok ? null : result.error.code).toBe('PERSISTENCE')
      expect(result.ok ? null : result.error.reason).toBe(
        'SQLITE_API_RESPONSE_FAILED',
      )
    })

    it('answers a body without the sessions list as an invalid response', async () => {
      const fetch = fakeFetch({ body: { items: [] } })

      const result = await clientWith(fetch).listSessionsByCourse(courseId)

      expect(result.ok ? null : result.error.reason).toBe(
        'SQLITE_API_INVALID_RESPONSE',
      )
    })

    it('answers an unreadable start instant as an invalid response', async () => {
      const fetch = fakeFetch({
        body: {
          sessions: [{ ...sessionBody, start_at: 'mañana a las nueve' }],
        },
      })

      const result = await clientWith(fetch).listSessionsByCourse(courseId)

      expect(result.ok ? null : result.error.reason).toBe(
        'SQLITE_API_INVALID_RESPONSE',
      )
    })

    it('treats a start instant without a time zone as unreadable', async () => {
      const fetch = fakeFetch({
        body: {
          sessions: [{ ...sessionBody, start_at: '2026-12-02T09:00:00' }],
        },
      })

      const result = await clientWith(fetch).listSessionsByCourse(courseId)

      expect(result.ok ? null : result.error.reason).toBe(
        'SQLITE_API_INVALID_RESPONSE',
      )
    })

    it('answers a request that fails or times out as a request failure', async () => {
      const fetch = fakeFetch({ reject: new Error('connect ECONNREFUSED') })

      const result = await clientWith(fetch).listSessionsByCourse(courseId)

      expect(result.ok ? null : result.error.code).toBe('PERSISTENCE')
      expect(result.ok ? null : result.error.reason).toBe(
        'SQLITE_API_REQUEST_FAILED',
      )
    })

    it('answers a body that is not JSON as a request failure', async () => {
      const fetch = fakeFetch({ body: undefined })

      const result = await clientWith(fetch).listSessionsByCourse(courseId)

      expect(result.ok ? null : result.error.reason).toBe(
        'SQLITE_API_REQUEST_FAILED',
      )
    })

    it('sends no request when the service token is missing', async () => {
      const fetch = fakeFetch({ body: { sessions: [] } })

      const result = await clientWith(fetch, {
        readServiceToken: () => undefined,
      }).listSessionsByCourse(courseId)

      expect(fetch).not.toHaveBeenCalled()
      expect(result.ok ? null : result.error.code).toBe('CONFIGURATION')
      expect(result.ok ? null : result.error.reason).toBe(
        'SQLITE_SERVICE_TOKEN_MISSING',
      )
    })

    it('sends no request when the service token has characters api-sqlite rejects', async () => {
      const fetch = fakeFetch({ body: { sessions: [] } })

      const result = await clientWith(fetch, {
        readServiceToken: () => 'token con espacios',
      }).listSessionsByCourse(courseId)

      expect(fetch).not.toHaveBeenCalled()
      expect(result.ok ? null : result.error.reason).toBe(
        'SQLITE_SERVICE_TOKEN_MISSING',
      )
    })

    it.each([
      ['no URL', undefined],
      ['a URL with credentials', 'http://user:pass@api-sqlite.test:3002'],
      ['a URL with a query', 'http://api-sqlite.test:3002?x=1'],
      ['a non-HTTP URL', 'ftp://api-sqlite.test'],
    ])('sends no request for %s', async (_label, url) => {
      const fetch = fakeFetch({ body: { sessions: [] } })

      const result = await clientWith(fetch, {
        readApiUrl: () => url,
      }).listSessionsByCourse(courseId)

      expect(fetch).not.toHaveBeenCalled()
      expect(result.ok ? null : result.error.reason).toBe(
        'SQLITE_API_URL_INVALID',
      )
    })
  })

  describe('findSessionWithAttendances', () => {
    it('reads the session with its marks from one response', async () => {
      const fetch = fakeFetch({
        body: { session: sessionBody, attendances: [markBody] },
      })

      const result =
        await clientWith(fetch).findSessionWithAttendances(sessionId)

      expect(fetch.mock.calls[0][0]).toBe(`${readApiUrl}/sessions/${sessionId}`)
      expect(result).toEqual({
        ok: true,
        value: {
          session: {
            id: sessionId,
            courseId,
            startsAt: '2026-12-02T09:00:00Z',
            status: 'closed',
            expectedCount: 2,
          },
          attendances: [{ studentId, status: 'absent' }],
        },
      })
    })

    it('answers a missing session as null, not as an error', async () => {
      const fetch = fakeFetch({
        status: 404,
        body: { error: 'session.missing' },
      })

      const result =
        await clientWith(fetch).findSessionWithAttendances(sessionId)

      expect(result).toEqual({ ok: true, value: null })
    })

    it('rejects a mark that belongs to another session', async () => {
      const fetch = fakeFetch({
        body: {
          session: sessionBody,
          attendances: [{ ...markBody, session_id: 'otra-sesion' }],
        },
      })

      const result =
        await clientWith(fetch).findSessionWithAttendances(sessionId)

      expect(result.ok ? null : result.error.reason).toBe(
        'SQLITE_API_INVALID_RESPONSE',
      )
    })

    it('rejects a session whose id is not the one requested', async () => {
      const fetch = fakeFetch({
        body: {
          session: { ...sessionBody, id: 'otra-sesion' },
          attendances: [],
        },
      })

      const result =
        await clientWith(fetch).findSessionWithAttendances(sessionId)

      expect(result.ok ? null : result.error.reason).toBe(
        'SQLITE_API_INVALID_RESPONSE',
      )
    })

    it('rejects a mark with a status api-sqlite does not know', async () => {
      const fetch = fakeFetch({
        body: {
          session: sessionBody,
          attendances: [{ ...markBody, status: 'justified' }],
        },
      })

      const result =
        await clientWith(fetch).findSessionWithAttendances(sessionId)

      expect(result.ok ? null : result.error.reason).toBe(
        'SQLITE_API_INVALID_RESPONSE',
      )
    })

    it('answers a server error as a response failure', async () => {
      const fetch = fakeFetch({
        status: 500,
        body: { error: 'internal_error' },
      })

      const result =
        await clientWith(fetch).findSessionWithAttendances(sessionId)

      expect(result.ok ? null : result.error.reason).toBe(
        'SQLITE_API_RESPONSE_FAILED',
      )
    })

    it('encodes the session id in the path so it cannot change the route', async () => {
      const fetch = fakeFetch({
        status: 404,
        body: { error: 'session.missing' },
      })

      await clientWith(fetch).findSessionWithAttendances('../sessions')

      expect(fetch.mock.calls[0][0]).toBe(
        `${readApiUrl}/sessions/..%2Fsessions`,
      )
    })
  })
})
