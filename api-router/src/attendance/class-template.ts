import type { SessionDto } from './dto'

// Plantilla de la clase de hoy: la sesión que la SDK crea la primera vez que se abre cada día.
// Desde ahí la SDK guarda la sesión y sus asistencias en api-sqlite.
export const sampleTimeZone = '+01:00'

export const sampleTeacherId = 'teacher-ventura-rodriguez'

// Cuenta de Auth0 del profesor de la clase de ejemplo: la única que ve todos sus avisos.
export const sampleTeacherEmail = 'profesor@atempo.test'

export const sampleCourse = {
  id: 'course-ai-engineering',
  name: 'AI Engineering',
  startsAt: '09:00',
  endsAt: '18:00',
  room: 'Aula 3',
  lateMinutes: 10,
}

export function isoAt(day: string, time: string): string {
  return `${day}T${time}:00${sampleTimeZone}`
}

export function sampleDay(now: number = Date.now()): string {
  return new Date(now + 60 * 60 * 1000).toISOString().slice(0, 10)
}

export function sampleSession(day: string): SessionDto {
  return {
    id: `session-${day}`,
    courseId: sampleCourse.id,
    courseName: sampleCourse.name,
    startsAt: isoAt(day, sampleCourse.startsAt),
    endsAt: isoAt(day, sampleCourse.endsAt),
    room: sampleCourse.room,
    state: 'scheduled',
    lateMinutes: sampleCourse.lateMinutes,
  }
}
