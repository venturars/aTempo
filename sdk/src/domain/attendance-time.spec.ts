import { createAttendanceTime } from './attendance-time'

describe('horario civil para asistencia', () => {
  it('conserva el día de la clase aunque el instante UTC pertenezca a la víspera', () => {
    const madrid = createAttendanceTime('Europe/Madrid')
    expect(madrid.civilTime(Date.parse('2026-07-12T22:00:00Z'))).toEqual({
      date: '2026-07-13',
      time: '00:00',
    })
    expect(madrid.toDateTime('2026-07-13', '00:05')).toBe(
      '2026-07-13T00:05:00+02:00',
    )
  })

  it('elige el primer instante de una hora repetida y conserva la hora civil al saltar', () => {
    const madrid = createAttendanceTime('Europe/Madrid')
    expect(madrid.toDateTime('2026-10-25', '02:30')).toBe(
      '2026-10-25T02:30:00+02:00',
    )
    expect(madrid.toDateTime('2026-03-29', '02:30')).toBe(
      '2026-03-29T02:30:00+01:00',
    )
    expect(madrid.toDateTime('2026-03-29', '03:30')).toBe(
      '2026-03-29T03:30:00+02:00',
    )
  })

  it('admite una zona configurada con un desfase de minutos', () => {
    const nepal = createAttendanceTime('Asia/Kathmandu')
    expect(nepal.toDateTime('2026-07-13', '00:05')).toBe(
      '2026-07-13T00:05:00+05:45',
    )
  })
})
