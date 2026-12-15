import type { AttendanceStatus } from './attendanceStatus'

export type ClassEntry = {
  date: string
  arrival: string | null
  status: AttendanceStatus
}

export type StudentAccount = {
  name: string
  email: string
  // Campos de person en PostgreSQL. La cuenta de ejemplo no los tiene.
  firstName?: string
  lastName?: string
  identificationDocument?: string
}

export type TodayClass = {
  name: string
  start: string
  end: string
  // Días con clase, como Date.getDay(): 0 es domingo, 1 es lunes.
  weekdays: number[]
  // Va dentro del QR del profesor. El código de 6 cifras sale de aquí (classCode.ts).
  id: string
}

export const exampleStudent: StudentAccount = {
  name: 'Ada López',
  email: 'ada.lopez@clase.test'
}

export const todayClass: TodayClass = {
  name: 'AI Engineering',
  start: '09:00',
  // La demo deja registrar toda la tarde. Con ?hora=21:30 se ve la clase terminada.
  end: '21:00',
  weekdays: [1, 2, 3, 4, 5],
  id: 'ATEMPO-CLASE-1109'
}

// Horario de la clase en el servidor, para los avisos. El fichaje de la demo usa todayClass.end.
export const noticeHours = { start: '09:00', end: '18:00' }

export const lateMinutes = 10

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}
