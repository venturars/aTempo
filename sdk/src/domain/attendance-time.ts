const minute = 60_000
const day = 24 * 60 * minute

export function createAttendanceTime(timeZone: string) {
  if (!/^[A-Za-z]/.test(timeZone)) {
    throw new RangeError('ATEMPO_ATTENDANCE_TIME_ZONE debe ser una zona IANA.')
  }
  const formatter = new Intl.DateTimeFormat('en-US', {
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

  function civilTime(instant: number) {
    const { year, month, day, hour, minute } = Object.fromEntries(
      formatter.formatToParts(instant).map(({ type, value }) => [type, value]),
    )
    return {
      date: `${year.padStart(4, '0')}-${month}-${day}`,
      time: `${hour}:${minute}`,
    }
  }

  function offsetAt(instant: number): number {
    const { date, time } = civilTime(instant)
    return (Date.parse(`${date}T${time}:00Z`) - instant) / minute
  }

  function toDateTime(date: string, time: string): string {
    const civil = `${date}T${time}:00`
    const utc = Date.parse(`${civil}Z`)
    const earlierOffset = offsetAt(utc - day)
    const offsets = [earlierOffset, offsetAt(utc + day)]
    // En el cambio de hora, se elige el primer instante de la hora repetida.
    // Si la hora se salta, el desfase anterior conserva la hora civil registrada.
    const offset =
      offsets
        .filter((offset) => {
          const local = civilTime(utc - offset * minute)
          return local.date === date && local.time === time
        })
        .toSorted((left, right) => right - left)[0] ?? earlierOffset
    const absolute = Math.abs(offset)
    const hours = String(Math.floor(absolute / 60)).padStart(2, '0')
    const minutes = String(absolute % 60).padStart(2, '0')
    return `${civil}${offset < 0 ? '-' : '+'}${hours}:${minutes}`
  }

  return { civilTime, toDateTime }
}

export type AttendanceTime = ReturnType<typeof createAttendanceTime>
