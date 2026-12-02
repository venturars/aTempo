import type { BadgeProps } from 'atempo-ui'
import type { TextKey } from '../lang/messages'
import { minutesOfDay } from './studentDate'

export type AttendanceStatus = 'presente' | 'tarde' | 'ausente'

export const statusLabelKey: Record<AttendanceStatus, TextKey> = {
  presente: 'attendance.status.present',
  tarde: 'attendance.status.late',
  ausente: 'attendance.status.absent'
}

const statusBadge: Record<AttendanceStatus, BadgeProps> = {
  presente: { variant: 'soft', size: 'sm', tone: 'success' },
  tarde: { variant: 'soft', size: 'sm', tone: 'warning' },
  ausente: { variant: 'soft', size: 'sm', tone: 'error' }
}

export function statusBadgeProps(status: AttendanceStatus): BadgeProps {
  return statusBadge[status]
}

export function statusForArrival(
  arrival: string,
  start: string,
  marginMinutes: number
): 'presente' | 'tarde' {
  return minutesOfDay(arrival) <= minutesOfDay(start) + marginMinutes ? 'presente' : 'tarde'
}

export function clockTime(now = new Date()): string {
  const hours = String(now.getHours()).padStart(2, '0')
  const minutes = String(now.getMinutes()).padStart(2, '0')
  return `${hours}:${minutes}`
}
