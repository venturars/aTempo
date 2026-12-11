import { classSessions, rosterNames, type Attendance, type SessionMarkBook } from './roster'

export type TrendScope = 'class' | 'student'

export type TrendStatus = 'present' | 'late' | 'absent'

export type TrendRecord = {
  student: string
  date: string
  status: TrendStatus
}

export type TrendPeriod = { from: string; to: string }

export type TrendInput = {
  scope: TrendScope
  period: TrendPeriod | null
  records: TrendRecord[]
}

export type TrendPattern = { title: string; explanation: string }

export type Trends = { period: TrendPeriod; patterns: TrendPattern[] }

export type DetectTrends = (input: TrendInput) => Promise<Trends>

const statusOfMark: Partial<Record<Attendance, TrendStatus>> = {
  presente: 'present',
  retraso: 'late',
  ausente: 'absent'
}

type TrendTarget = { scope: 'class' } | { scope: 'student'; student: string }

// Reúne los registros de todo el histórico. Las sesiones canceladas no cuentan.
// Las marcas guardadas en el panel tienen prioridad sobre las de la sesión.
export function buildTrendInput(
  target: TrendTarget,
  sessionMarks: SessionMarkBook = {}
): TrendInput {
  const records: TrendRecord[] = []
  const dates: string[] = []
  for (const session of classSessions) {
    if (session.cancel || session.rows === null) continue
    let sessionHasRecords = false
    for (const row of session.rows) {
      if (target.scope === 'student' && row.name !== target.student) continue
      const status = statusOfMark[sessionMarks[session.id]?.[row.name] ?? row.mark]
      if (status === undefined) continue
      records.push({ student: row.name, date: session.id, status })
      sessionHasRecords = true
    }
    if (sessionHasRecords) dates.push(session.id)
  }
  dates.sort()
  const period = dates.length > 0 ? { from: dates[0], to: dates[dates.length - 1] } : null
  return { scope: target.scope, period, records }
}

// Con menos de 4 sesiones celebradas (clase) o 4 registros (alumno) no se llama a la IA.
export const MIN_TREND_RECORDS = 4

export function hasEnoughData(input: TrendInput): boolean {
  if (input.scope === 'student') return input.records.length >= MIN_TREND_RECORDS
  const heldSessions = new Set(input.records.map((record) => record.date))
  return heldSessions.size >= MIN_TREND_RECORDS
}

export type AliasMap = Record<string, string>

const ALIAS_PREFIX = 'alumno'

// Cambia cada alumno por «alumno N», con N según su orden en la lista (desde 1).
// Devuelve el input solo con alias, fechas y estados, y el mapa alias → nombre,
// que se queda en el renderer y no se envía.
export function pseudonymizeInput<Input extends TrendInput>(
  input: Input
): { input: Input; aliasMap: AliasMap } {
  const aliasMap: AliasMap = {}
  const aliasOf = new Map<string, string>()
  const records = input.records.map((record) => {
    let alias = aliasOf.get(record.student)
    if (alias === undefined) {
      const position = rosterNames.indexOf(record.student)
      if (position === -1) throw new Error('El alumno no está en la lista.')
      alias = `${ALIAS_PREFIX} ${position + 1}`
      aliasOf.set(record.student, alias)
      aliasMap[alias] = record.student
    }
    return { ...record, student: alias }
  })
  return { input: { ...input, records }, aliasMap }
}

// Pone los nombres reales en lugar de los alias. Admite un alias individual
// y listas compactas que la IA puede devolver, como «alumnos 1,2 y 10».
export function revealAliases(trends: Trends, aliasMap: AliasMap): Trends {
  const aliasList = new RegExp(`\\b${ALIAS_PREFIX}s?\\s+(\\d+(?:\\s*(?:,|y)\\s*\\d+)*)\\b`, 'gi')
  const reveal = (value: string): string =>
    value.replace(aliasList, (found, numbers: string) => {
      const names: string[] = []
      for (const number of numbers.match(/\d+/g) ?? []) {
        const name = aliasMap[`${ALIAS_PREFIX} ${number}`]
        if (name === undefined) return found
        names.push(name)
      }
      if (names.length < 2) return names[0] ?? found
      return `${names.slice(0, -1).join(', ')} y ${names.at(-1)}`
    })
  return {
    period: trends.period,
    patterns: trends.patterns.map((pattern) => ({
      title: reveal(pattern.title),
      explanation: reveal(pattern.explanation)
    }))
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

// Valida la respuesta del router. Lanza si no tiene la forma de Trends.
export function parseTrends(response: unknown): Trends {
  if (!isObject(response) || !isObject(response.period) || !Array.isArray(response.patterns)) {
    throw new Error('La respuesta no es una lista de patrones.')
  }
  const { from, to } = response.period
  if (!isCalendarDate(from) || !isCalendarDate(to)) {
    throw new Error('El periodo de la respuesta no tiene fechas válidas.')
  }
  const patterns = response.patterns.map((item): TrendPattern => {
    if (!isObject(item) || !isText(item.title) || !isText(item.explanation)) {
      throw new Error('Un patrón de la respuesta no es válido.')
    }
    return { title: item.title.trim(), explanation: item.explanation.trim() }
  })
  return { period: { from, to }, patterns }
}

// Envía los registros a api-router por el mismo canal que la pestaña Hoy.
export const detectTrends: DetectTrends = async (input) => {
  const send = globalThis.window?.api?.router?.request
  if (send === undefined) throw new Error('No hay canal con el servidor.')
  const response = await send({
    method: 'POST',
    path: '/trends',
    body: { scope: input.scope, records: input.records }
  })
  if (response.kind === 'no-response') throw new Error('El servidor no ha respondido.')
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`El servidor respondió ${response.status}.`)
  }
  return parseTrends(response.body)
}
