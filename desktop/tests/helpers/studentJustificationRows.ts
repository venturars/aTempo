import { classSessions, type JustificationEntry } from '../../src/renderer/src/panel/roster'

const total = 25
const sampleTime = classSessions[0].time

export const studentJustificationRows: JustificationEntry[] = Array.from(
  { length: total },
  (_, index) => {
    const day = new Date(2026, 8, 1 + index)
    const sessionId = [
      day.getFullYear(),
      String(day.getMonth() + 1).padStart(2, '0'),
      String(day.getDate()).padStart(2, '0')
    ].join('-')
    return {
      name: 'Alumno demo',
      sessionId,
      sessionTime: sampleTime,
      reason: `Motivo ${index + 1}`,
      status: index % 2 === 0 ? 'ok' : 'pend'
    }
  }
)
