import type { ClassNotice } from '../domain/class-notice'
import type { TeacherSessionFetch } from './sqlite-teacher-session-client'
import { createSqliteNoticeClient } from './sqlite-notice-client'

const apiUrl = 'http://api-sqlite.test:3002'
const serviceToken = 'service-token-test'
const notice: ClassNotice = {
  id: '5b1f0c2e-8d4a-4f6b-9a3e-2c7d1e0f4a11',
  courseId: 'course-ai',
  studentId: 'ada',
  kind: 'late',
  date: '2026-12-15',
  arrivalTime: '09:30',
  reason: 'Tren',
  createdAt: '2026-12-14T08:30:00.000Z',
}

function respondWith(status: number, body?: unknown) {
  return jest.fn<
    ReturnType<TeacherSessionFetch>,
    Parameters<TeacherSessionFetch>
  >(async () => ({ status, json: async () => body }))
}

function makeClient(
  fetch: TeacherSessionFetch,
  overrides: {
    readApiUrl?: () => string | undefined
    readServiceToken?: () => string | undefined
  } = {},
) {
  return createSqliteNoticeClient({
    fetch,
    readApiUrl: overrides.readApiUrl ?? (() => apiUrl),
    readServiceToken: overrides.readServiceToken ?? (() => serviceToken),
  })
}

describe('sqlite notice client', () => {
  it('sends the service token as Bearer and keeps the course out of the token', async () => {
    const fetch = respondWith(200, [notice])
    const client = makeClient(fetch)

    await client.listByCourse('course-ai')

    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe(`${apiUrl}/student-notices?courseId=course-ai`)
    expect(init.method).toBe('GET')
    expect(init.headers).toEqual({ Authorization: `Bearer ${serviceToken}` })
    expect(init.redirect).toBe('error')
    expect(String(url)).not.toContain(serviceToken)
  })

  it('sends the student id in the body of the lookup, not in the URL', async () => {
    const fetch = respondWith(200, [notice])
    const client = makeClient(fetch)

    await client.listByStudent('ada')

    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe(`${apiUrl}/student-notices/lookup`)
    expect(init.method).toBe('POST')
    expect(init.body).toBe(JSON.stringify({ studentId: 'ada' }))
    expect(String(url)).not.toContain('ada')
  })

  it.each([
    { name: 'missing', token: undefined },
    { name: 'blank', token: '   ' },
  ])(
    'does not call api-sqlite and reports CONFIGURATION when the token is $name',
    async ({ token }) => {
      const fetch = respondWith(200, [])
      const client = makeClient(fetch, { readServiceToken: () => token })

      const result = await client.listByCourse('course-ai')

      expect(fetch).not.toHaveBeenCalled()
      expect(!result.ok && result.error.code).toBe('CONFIGURATION')
      expect(!result.ok && result.error.reason).toBe(
        'SQLITE_SERVICE_TOKEN_MISSING',
      )
    },
  )

  it('reports an invalid API URL as CONFIGURATION without calling it', async () => {
    const fetch = respondWith(200, [])
    const client = makeClient(fetch, { readApiUrl: () => 'api-sqlite:3002' })

    const result = await client.add(notice)

    expect(fetch).not.toHaveBeenCalled()
    expect(!result.ok && result.error.reason).toBe('SQLITE_API_URL_INVALID')
  })

  it('reports a rejected service token as PERSISTENCE, never as a session error', async () => {
    const client = makeClient(respondWith(401, { code: 'unauthorized' }))

    const result = await client.listByCourse('course-ai')

    expect(!result.ok && result.error.code).toBe('PERSISTENCE')
    expect(!result.ok && result.error.reason).toBe(
      'SQLITE_SERVICE_TOKEN_REJECTED',
    )
  })

  it('reports an api-sqlite failure status as PERSISTENCE with the status only', async () => {
    const client = makeClient(
      respondWith(503, { detail: 'base de datos caída' }),
    )

    const result = await client.listByStudent('ada')

    expect(!result.ok && result.error.code).toBe('PERSISTENCE')
    expect(!result.ok && result.error.reason).toBe('SQLITE_API_RESPONSE_FAILED')
    expect(!result.ok && result.error.message).not.toContain('caída')
  })

  it('reports a network failure with fixed text and no host or cause message', async () => {
    const fetch: TeacherSessionFetch = async () => {
      throw new Error('connect ECONNREFUSED api-sqlite.test:3002 Tren')
    }
    const client = makeClient(fetch)

    const result = await client.listByCourse('course-ai')

    expect(!result.ok && result.error.reason).toBe('SQLITE_API_REQUEST_FAILED')
    const serialized = JSON.stringify(!result.ok && result.error.message)
    expect(serialized).not.toContain('ECONNREFUSED')
    expect(serialized).not.toContain('Tren')
  })

  it('returns created true for a 201 and false for a 200 on a resent id', async () => {
    const created = await makeClient(respondWith(201, notice)).add(notice)
    const resent = await makeClient(respondWith(200, notice)).add(notice)

    expect(created).toEqual({ ok: true, value: { notice, created: true } })
    expect(resent).toEqual({ ok: true, value: { notice, created: false } })
  })

  it('sends the notice as JSON to the base route with the Bearer token', async () => {
    const fetch = respondWith(201, notice)

    await makeClient(fetch).add(notice)

    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe(`${apiUrl}/student-notices`)
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({
      Authorization: `Bearer ${serviceToken}`,
      'Content-Type': 'application/json',
    })
    expect(JSON.parse(String(init.body))).toEqual(notice)
  })

  it('keeps only the notice fields the service sent', async () => {
    const extra = {
      ...notice,
      studentEmail: 'ada.lopez@clase.test',
      secret: 'x',
    }
    const client = makeClient(respondWith(200, [extra]))

    const result = await client.listByCourse('course-ai')

    expect(result.ok && result.value).toEqual([notice])
  })

  it('rejects a stored notice whose id is not the one sent', async () => {
    const client = makeClient(respondWith(201, { ...notice, id: 'otro-id' }))

    const result = await client.add(notice)

    expect(!result.ok && result.error.reason).toBe(
      'SQLITE_API_INVALID_RESPONSE',
    )
  })

  it('rejects a list that carries a notice of another course', async () => {
    const client = makeClient(
      respondWith(200, [{ ...notice, courseId: 'course-otra' }]),
    )

    const result = await client.listByCourse('course-ai')

    expect(!result.ok && result.error.reason).toBe(
      'SQLITE_API_INVALID_RESPONSE',
    )
  })

  it('rejects a list that carries a notice of another student', async () => {
    const client = makeClient(
      respondWith(200, [{ ...notice, studentId: 'victor' }]),
    )

    const result = await client.listByStudent('ada')

    expect(!result.ok && result.error.reason).toBe(
      'SQLITE_API_INVALID_RESPONSE',
    )
  })
})
