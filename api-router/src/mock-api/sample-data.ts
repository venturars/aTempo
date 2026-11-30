import type { CourseStudentDto, SessionDto } from './dto'

export const sampleTimeZone = '+01:00'

export const sampleTeacherId = 'teacher-ventura-rodriguez'

export const sampleCourse = {
  id: 'course-ai-engineering',
  name: 'AI Engineering',
  startsAt: '09:00',
  endsAt: '18:00',
  room: 'Aula 3',
  lateMinutes: 10,
}

const rosterNames = [
  'Diego Molero',
  'Diego Torres',
  'Ella Deyavorsky',
  'Esther Patino',
  'Jimena Duran',
  'Jose Miguel',
  'Luis Duque',
  'Manuel Diaz',
  'Maria Osipuk',
  'Meghan Martin',
  'Miguel Rodriguez',
  'Raul Santamaria',
  'Sergio Cortes',
  'Sergio Moras',
  'Victor Chang',
]

function slugOf(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
}

export function isoAt(day: string, time: string): string {
  return `${day}T${time}:00${sampleTimeZone}`
}

export function dayOf(iso: string): string {
  return iso.slice(0, 10)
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

// Ada López es la alumna de demo de la web (ada.lopez@clase.test en Auth0). Está en la clase
// para que pueda registrar su llegada con el QR del profesor (POST /check-ins).
const webDemoStudent: CourseStudentDto = {
  studentId: 'student-ada-lopez',
  name: 'Ada López',
  email: 'ada.lopez@clase.test',
}

export function sampleStudents(): CourseStudentDto[] {
  return [
    { ...webDemoStudent },
    ...rosterNames.map((name) => ({
      studentId: `student-${slugOf(name)}`,
      name,
      email: `${slugOf(name)}@atempo.test`,
    })),
  ]
}

// El código del QR cambia cada 30 segundos con la misma regla que la web del alumno
// (web/src/student/classCode.ts) y el mock del escritorio:
//   periodo = floor(ahora / 30000)
//   código  = FNV-1a de «ATEMPO-CLASE-1109:<periodo>», módulo 1000000, con 6 cifras
export const checkInClassId = 'ATEMPO-CLASE-1109'
export const codePeriodMilliseconds = 30_000

function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

export function codePeriodOf(now: number): number {
  return Math.floor(now / codePeriodMilliseconds)
}

export function codeForPeriod(period: number): string {
  return String(fnv1a(`${checkInClassId}:${period}`) % 1000000).padStart(6, '0')
}
