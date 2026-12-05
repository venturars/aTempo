import { AppError } from '../shared/app-error'
import { err, ok, Result } from '../shared/result'
import { parseDateOnly } from './scalars'

export type TrendScope = 'class' | 'student'

/** Un registro de asistencia ya seudonimizado: alias, fecha y estado. */
export type TrendRecord = {
  student: string
  date: string
  status: string
}

export type TrendInput = {
  scope: TrendScope
  records: TrendRecord[]
}

export type TrendPattern = {
  title: string
  explanation: string
}

export type AttendanceTrends = {
  period: { from: string; to: string }
  patterns: TrendPattern[]
}

const INVALID_RESPONSE = 'La respuesta de la IA no es una lista de patrones.'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parsePattern(value: unknown): Result<TrendPattern> {
  if (!isRecord(value)) {
    return err(new AppError('VALIDATION', INVALID_RESPONSE))
  }
  const { title, explanation } = value
  if (typeof title !== 'string' || title.trim() === '') {
    return err(new AppError('VALIDATION', INVALID_RESPONSE))
  }
  if (typeof explanation !== 'string' || explanation.trim() === '') {
    return err(new AppError('VALIDATION', INVALID_RESPONSE))
  }
  return ok({ title: title.trim(), explanation: explanation.trim() })
}

/** Valida el JSON de la IA: `{ patterns: { title, explanation }[] }`. */
export function parseTrendPatterns(response: unknown): Result<TrendPattern[]> {
  if (!isRecord(response) || !Array.isArray(response.patterns)) {
    return err(new AppError('VALIDATION', INVALID_RESPONSE))
  }
  const patterns: TrendPattern[] = []
  for (const item of response.patterns) {
    const pattern = parsePattern(item)
    if (!pattern.ok) return pattern
    patterns.push(pattern.value)
  }
  return ok(patterns)
}

/** El periodo sale de las fechas enviadas, no de lo que diga la IA. */
export function periodOf(records: TrendRecord[]): {
  from: string
  to: string
} {
  const dates = records.map((record) => record.date).sort()
  return { from: dates[0], to: dates[dates.length - 1] }
}

export function parseTrendInput(input: unknown): Result<TrendInput> {
  if (!isRecord(input)) {
    return err(new AppError('VALIDATION', 'La petición no es válida.'))
  }
  if (input.scope !== 'class' && input.scope !== 'student') {
    return err(
      new AppError('VALIDATION', 'El ámbito debe ser class o student.'),
    )
  }
  if (!Array.isArray(input.records) || input.records.length === 0) {
    return err(new AppError('VALIDATION', 'Faltan registros de asistencia.'))
  }
  const records: TrendRecord[] = []
  for (const item of input.records) {
    if (
      !isRecord(item) ||
      typeof item.student !== 'string' ||
      item.student.trim() === '' ||
      typeof item.status !== 'string' ||
      item.status.trim() === '' ||
      typeof item.date !== 'string'
    ) {
      return err(new AppError('VALIDATION', 'Un registro no es válido.'))
    }
    const date = parseDateOnly(item.date)
    if (!date.ok) return date
    records.push({
      student: item.student.trim(),
      date: date.value,
      status: item.status.trim(),
    })
  }
  return ok({ scope: input.scope, records })
}
