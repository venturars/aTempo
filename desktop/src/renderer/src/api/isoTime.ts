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

// Hora de reloj en la zona de la sesión. Sin zona, se usa el desfase de su inicio.
export function clockTimeInSession(
  instant: string,
  session: { startsAt: string; timeZone?: string }
): string {
  return session.timeZone
    ? clockTimeInZone(instant, session.timeZone)
    : clockTimeAtSessionOffset(instant, session.startsAt)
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

function civilParts(instant: number, timeZone: string): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      calendar: 'iso8601',
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    })
      .formatToParts(instant)
      .map(({ type, value }) => [type, value])
  )
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`
  }
}

export function clockTimeInZone(instant: string, timeZone: string): string {
  return civilParts(Date.parse(instant), timeZone).time
}

// Preserve the recorded occurrence when editing a repeated civil time.
// Otherwise use the first occurrence, matching the SDK.
// A skipped clock time has no corresponding instant and cannot be submitted.
export function atSessionTimeInZone(
  startsAt: string,
  time: string,
  timeZone: string,
  existing?: string | null
): string | null {
  const date = civilParts(Date.parse(startsAt), timeZone).date
  const civilUtc = Date.parse(`${date}T${time}:00Z`)
  const day = 24 * 60 * 60 * 1000
  const candidates = [civilUtc - day, civilUtc + day].map((probe) => {
    const local = civilParts(probe, timeZone)
    const offset = Date.parse(`${local.date}T${local.time}:00Z`) - probe
    return civilUtc - offset
  })
  const valid = candidates.filter((candidate) => {
    const local = civilParts(candidate, timeZone)
    return local.date === date && local.time === time
  })
  if (valid.length === 0) return null
  const existingMinute = existing ? Math.floor(Date.parse(existing) / 60_000) * 60_000 : NaN
  const selected = valid.includes(existingMinute) ? existingMinute : Math.min(...valid)
  return new Date(selected).toISOString()
}
