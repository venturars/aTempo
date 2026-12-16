const sampleTimeZone = '+01:00'

export function isoAt(day: string, time: string): string {
  return `${day}T${time}:00${sampleTimeZone}`
}

export function atSessionTime(sessionStartsAt: string, time: string): string {
  return `${sessionStartsAt.slice(0, 11)}${time}:00${sessionStartsAt.slice(19)}`
}

export function clockTime(iso: string): string {
  return iso.slice(11, 16)
}

export function clockTimeAtSessionOffset(instant: string, startsAt: string): string {
  const start = Date.parse(startsAt)
  const civilStartAsUtc = Date.parse(`${startsAt.slice(0, 19)}Z`)
  const arrival = Date.parse(instant)
  if (![start, civilStartAsUtc, arrival].every(Number.isFinite)) return clockTime(instant)
  return clockTime(new Date(arrival + civilStartAsUtc - start).toISOString())
}

export function dayOf(iso: string): string {
  return iso.slice(0, 10)
}

export function isClockTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function localDay(date: Date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}
