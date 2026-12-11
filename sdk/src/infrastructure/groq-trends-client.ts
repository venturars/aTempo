import {
  parseTrendPatterns,
  TrendInput,
  TrendPattern,
} from '../domain/attendance-trends'
import { TrendsDetector } from '../domain/trends-detector'
import { AppError } from '../shared/app-error'
import { err, Result } from '../shared/result'

export const GROQ_CHAT_COMPLETIONS_URL =
  'https://api.groq.com/openai/v1/chat/completions'

const DEFAULT_TIMEOUT_MS = 60000
const UNAVAILABLE = 'La IA no está disponible.'
const INVALID_RESPONSE = 'La respuesta de la IA no es una lista de patrones.'

export type GroqConfig = {
  apiKey: string | undefined
  model: string | undefined
}

export type GroqTrendsClientInput = {
  fetch: GroqFetch
  readConfig: () => GroqConfig
  timeoutMs?: number
}

export type GroqFetch = (
  input: string,
  init: {
    method: string
    headers: Record<string, string>
    body: string
    signal?: AbortSignal
  },
) => Promise<{
  ok: boolean
  status: number
  json: () => Promise<unknown>
}>

export const TRENDS_SYSTEM_PROMPT = [
  'Eres un asistente que detecta patrones de asistencia en una clase.',
  'Recibes registros con alumno (un alias como "alumno 1"), fecha (YYYY-MM-DD) y estado de asistencia.',
  'Devuelve solo patrones que los registros enviados sostengan con evidencia; si no hay ninguno claro, devuelve una lista vacía.',
  'Cita a los alumnos por su alias, tal cual, sin cambiarlo ni inventar nombres.',
  'Escribe el alias completo de cada alumno, también en las listas: "alumno 1, alumno 2 y alumno 10", nunca "alumnos 1, 2 y 10".',
  'Escribe en español claro para un profesor: cada patrón tiene un título corto y una explicación breve.',
  'Responde solo con este JSON, sin texto alrededor: {"patterns":[{"title":"...","explanation":"..."}]}',
].join('\n')

function buildBody(model: string, input: TrendInput): string {
  return JSON.stringify({
    model,
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: TRENDS_SYSTEM_PROMPT },
      { role: 'user', content: JSON.stringify(input) },
    ],
  })
}

function readContent(body: unknown): string | undefined {
  const choices = (body as { choices?: unknown } | null)?.choices
  if (!Array.isArray(choices)) return undefined
  const content = (
    choices[0] as { message?: { content?: unknown } } | undefined
  )?.message?.content
  return typeof content === 'string' ? content : undefined
}

export function createGroqTrendsClient(
  input: GroqTrendsClientInput,
): TrendsDetector {
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS

  return async function detect(
    trendInput: TrendInput,
  ): Promise<Result<TrendPattern[]>> {
    const { apiKey, model } = input.readConfig()
    const key = apiKey?.trim()
    const modelName = model?.trim()
    if (!key || !modelName) {
      return err(
        new AppError('AI_UNAVAILABLE', 'Falta la configuración de la IA.'),
      )
    }

    let body: unknown
    try {
      const response = await input.fetch(GROQ_CHAT_COMPLETIONS_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: buildBody(modelName, trendInput),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!response.ok) {
        return err(new AppError('AI_UNAVAILABLE', UNAVAILABLE, response.status))
      }
      body = await response.json()
    } catch (cause) {
      return err(new AppError('AI_UNAVAILABLE', UNAVAILABLE, cause))
    }

    const content = readContent(body)
    if (content === undefined) {
      return err(new AppError('AI_UNAVAILABLE', INVALID_RESPONSE))
    }
    let parsedContent: unknown
    try {
      parsedContent = JSON.parse(content)
    } catch {
      return err(new AppError('AI_UNAVAILABLE', INVALID_RESPONSE))
    }
    const patterns = parseTrendPatterns(parsedContent)
    if (!patterns.ok) {
      return err(new AppError('AI_UNAVAILABLE', INVALID_RESPONSE))
    }
    return patterns
  }
}
