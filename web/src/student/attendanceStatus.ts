import type { TextKey } from '../lang/messages'
import { minutesOfDay } from './studentDate'

export type AttendanceStatus = 'presente' | 'tarde' | 'ausente' | 'justificado'

export const statusLabelKey: Record<AttendanceStatus, TextKey> = {
  presente: 'attendance.status.present',
  tarde: 'attendance.status.late',
  ausente: 'attendance.status.absent',
  justificado: 'attendance.status.justified'
}

const statusBadge: Record<AttendanceStatus, string> = {
  presente: 'badge badge-sm badge-soft badge-success',
  tarde: 'badge badge-sm badge-soft badge-warning',
  ausente: 'badge badge-sm badge-soft badge-error',
  justificado: 'badge badge-sm badge-soft badge-info'
}

export function statusBadgeClass(status: AttendanceStatus): string {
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

export function clockTime(iso: string): string {
  return iso.slice(11, 16)
}

export function isAttendanceTimestamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) &&
    Number.isFinite(Date.parse(value))
  )
}
