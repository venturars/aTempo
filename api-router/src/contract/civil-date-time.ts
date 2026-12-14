import { validationFailed } from './contract-exception'

// Fecha y hora civiles de `asOf` en la zona del cliente. La query solo admite time_zone.
export function civilDateAndTime(query: Record<string, unknown>, asOf: number) {
  const { time_zone: timeZone } = query
  if (
    Object.keys(query).length !== 1 ||
    typeof timeZone !== 'string' ||
    !/^[A-Za-z]/.test(timeZone)
  ) {
    throw invalidTimeZone()
  }

  let formatter: Intl.DateTimeFormat
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      calendar: 'iso8601',
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
  } catch (error) {
    if (error instanceof RangeError) throw invalidTimeZone()
    throw error
  }

  const { year, month, day, hour, minute } = Object.fromEntries(
    formatter.formatToParts(asOf).map(({ type, value }) => [type, value]),
  )
  return {
    timeZone,
    date: `${year.padStart(4, '0')}-${month}-${day}`,
    time: `${hour}:${minute}`,
  }
}

function invalidTimeZone() {
  return validationFailed([
    {
      field: 'time_zone',
      message: 'Envía solo el parámetro time_zone con una zona horaria IANA.',
    },
  ])
}
