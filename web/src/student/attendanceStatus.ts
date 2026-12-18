import type { BadgeLook } from 'atempo-ui'
import type { TextKey } from '../lang/messages'
import { isScheduledSessionId } from './classCode'
import { minutesOfDay } from './studentDate'

export type AttendanceStatus = 'presente' | 'tarde' | 'ausente' | 'justificado'

export const statusLabelKey: Record<AttendanceStatus, TextKey> = {
  presente: 'attendance.status.present',
  tarde: 'attendance.status.late',
  ausente: 'attendance.status.absent',
  justificado: 'attendance.status.justified'
}

const statusBadge: Record<AttendanceStatus, BadgeLook> = {
  presente: { variant: 'soft', size: 'sm', tone: 'success' },
  tarde: { variant: 'soft', size: 'sm', tone: 'warning' },
  ausente: { variant: 'soft', size: 'sm', tone: 'error' },
  justificado: { variant: 'soft', size: 'sm', tone: 'info' }
}

export function statusBadgeProps(status: AttendanceStatus): BadgeLook {
  return statusBadge[status]
}

export function countsAsAttendance(status: AttendanceStatus): boolean {
  return status === 'presente' || status === 'tarde'
}

export function statusForArrival(
  arrival: string,
  start: string,
  marginMinutes: number
): 'presente' | 'tarde' {
  return minutesOfDay(arrival) <= minutesOfDay(start) + marginMinutes ? 'presente' : 'tarde'
}

export function attendanceClockTime(iso: string, sessionId: string | null): string {
  if (!isScheduledSessionId(sessionId)) return iso.slice(11, 16)
  const arrival = new Date(iso.replace(' ', 'T'))
  const hour = String(arrival.getHours()).padStart(2, '0')
  const minute = String(arrival.getMinutes()).padStart(2, '0')
  return `${hour}:${minute}`
}

export function isAttendanceTimestamp(value: unknown): value is string {
  const timestampPattern =
    /^\d{4}-\d{2}-\d{2}[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:[Zz]|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?$/
  if (typeof value !== 'string' || !timestampPattern.test(value)) return false

  const day = value.slice(0, 10)
  const date = new Date(`${day}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day
}
