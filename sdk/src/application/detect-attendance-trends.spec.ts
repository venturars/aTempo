import { createSdk } from '../composition/create-sdk'
import {
  GROQ_CHAT_COMPLETIONS_URL,
  GroqConfig,
  GroqFetch,
} from '../infrastructure/groq-trends-client'

const config = { apiKey: 'clave-de-prueba', model: 'modelo-de-prueba' }

const input = {
  scope: 'class',
  records: [
    { student: 'alumno 1', date: '2026-10-05', status: 'late' },
    { student: 'alumno 2', date: '2026-09-14', status: 'present' },
    { student: 'alumno 1', date: '2026-11-02', status: 'absent' },
    { student: 'alumno 2', date: '2026-09-21', status: 'present' },
  ],
}

const aiPatterns = {
  patterns: [
    {
      title: ' Llega tarde los lunes ',
      explanation: ' alumno 1 llega tarde. ',
    },
  ],
}

function groqAnswering(content: string) {
  return jest.fn<ReturnType<GroqFetch>, Parameters<GroqFetch>>(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content } }] }),
  }))
}

function sdkWith(
  groqFetch: GroqFetch,
  readGroqConfig: () => GroqConfig = () => config,
) {
  return createSdk({ groqFetch, readGroqConfig })
}

describe('detectAttendanceTrends', () => {
  it('asks Groq with the configured model and returns validated patterns', async () => {
    const groqFetch = groqAnswering(JSON.stringify(aiPatterns))

    const result = await sdkWith(groqFetch).detectAttendanceTrends(input)

    expect(result).toEqual({
      ok: true,
      value: {
        period: { from: '2026-09-14', to: '2026-11-02' },
        patterns: [
          {
            title: 'Llega tarde los lunes',
            explanation: 'alumno 1 llega tarde.',
          },
        ],
      },
    })
    expect(groqFetch).toHaveBeenCalledTimes(1)
    const [url, init] = groqFetch.mock.calls[0]
    expect(url).toBe(GROQ_CHAT_COMPLETIONS_URL)
    expect(init.method).toBe('POST')
    expect(init.headers.Authorization).toBe('Bearer clave-de-prueba')
    const body = JSON.parse(init.body)
    expect(body.model).toBe('modelo-de-prueba')
    expect(body.temperature).toBe(0)
    expect(body.response_format).toEqual({ type: 'json_object' })
    expect(body.messages[0].role).toBe('system')
    expect(JSON.parse(body.messages[1].content)).toEqual(input)
  })

  it('calculates the period from the sent dates, not from the AI answer', async () => {
    const groqFetch = groqAnswering(
      JSON.stringify({
        ...aiPatterns,
        period: { from: '1999-01-01', to: '1999-12-31' },
      }),
    )

    const result = await sdkWith(groqFetch).detectAttendanceTrends(input)

    expect(result.ok && result.value.period).toEqual({
      from: '2026-09-14',
      to: '2026-11-02',
    })
  })

  it('returns an empty list when the AI finds no pattern', async () => {
    const groqFetch = groqAnswering(JSON.stringify({ patterns: [] }))

    const result = await sdkWith(groqFetch).detectAttendanceTrends(input)

    expect(result.ok && result.value.patterns).toEqual([])
  })

  it('rejects an invalid request without calling Groq', async () => {
    const groqFetch = groqAnswering(JSON.stringify(aiPatterns))
    const sdk = sdkWith(groqFetch)

    const invalidInputs = [
      null,
      { scope: 'school', records: input.records },
      { scope: 'class', records: [] },
      { scope: 'class', records: [{ student: 'alumno 1', date: 'ayer' }] },
    ]
    for (const invalid of invalidInputs) {
      const result = await sdk.detectAttendanceTrends(invalid)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error.code).toBe('VALIDATION')
    }
    expect(groqFetch).not.toHaveBeenCalled()
  })

  it.each([
    ['no key', { apiKey: undefined, model: 'modelo-de-prueba' }],
    ['blank key', { apiKey: '   ', model: 'modelo-de-prueba' }],
    ['no model', { apiKey: 'clave-de-prueba', model: undefined }],
  ])('returns AI_UNAVAILABLE without calling Groq with %s', async (_, bad) => {
    const groqFetch = groqAnswering(JSON.stringify(aiPatterns))

    const result = await sdkWith(groqFetch, () => bad).detectAttendanceTrends(
      input,
    )

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('AI_UNAVAILABLE')
    expect(groqFetch).not.toHaveBeenCalled()
  })

  it('returns AI_UNAVAILABLE when the sdk has no configuration', async () => {
    const groqFetch = groqAnswering(JSON.stringify(aiPatterns))

    const result = await createSdk({ groqFetch }).detectAttendanceTrends(input)

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('AI_UNAVAILABLE')
    expect(groqFetch).not.toHaveBeenCalled()
  })

  it('returns AI_UNAVAILABLE when Groq answers with an error status', async () => {
    const groqFetch: GroqFetch = async () => ({
      ok: false,
      status: 503,
      json: async () => ({}),
    })

    const result = await sdkWith(groqFetch).detectAttendanceTrends(input)

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('AI_UNAVAILABLE')
  })

  it('returns AI_UNAVAILABLE when the network call fails', async () => {
    const groqFetch: GroqFetch = async () => {
      throw new Error('network down')
    }

    const result = await sdkWith(groqFetch).detectAttendanceTrends(input)

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('AI_UNAVAILABLE')
  })

  it('returns AI_UNAVAILABLE when the HTTP body is not JSON', async () => {
    const groqFetch: GroqFetch = async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token')
      },
    })

    const result = await sdkWith(groqFetch).detectAttendanceTrends(input)

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('AI_UNAVAILABLE')
  })

  it.each([
    ['text that is not JSON', 'Aquí tienes los patrones'],
    ['JSON without patterns', JSON.stringify({ result: [] })],
    ['patterns that are not a list', JSON.stringify({ patterns: 'x' })],
    [
      'a pattern without explanation',
      JSON.stringify({ patterns: [{ title: 'Solo título' }] }),
    ],
    [
      'a pattern with blank title',
      JSON.stringify({ patterns: [{ title: ' ', explanation: 'texto' }] }),
    ],
  ])('returns AI_UNAVAILABLE when the AI answers %s', async (_, content) => {
    const result = await sdkWith(groqAnswering(content)).detectAttendanceTrends(
      input,
    )

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('AI_UNAVAILABLE')
  })

  it('returns AI_UNAVAILABLE when the answer has no choices', async () => {
    const groqFetch: GroqFetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ choices: [] }),
    })

    const result = await sdkWith(groqFetch).detectAttendanceTrends(input)

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('AI_UNAVAILABLE')
  })
})
