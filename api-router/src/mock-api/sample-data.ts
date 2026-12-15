import type { CourseStudentDto } from '../attendance/dto'

// La plantilla de la clase de hoy vive en `attendance/`; aquí se reexporta para las pruebas e2e.
export {
  isoAt,
  sampleCourse,
  sampleDay,
  sampleSession,
  sampleTeacherEmail,
  sampleTeacherId,
  sampleTimeZone,
} from '../attendance/class-template'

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

// La regla del código del QR vive en la SDK. La prueba e2e del mock importa de aquí las dos
// funciones para calcular el código que espera.
export { codeForPeriod, codePeriodOf } from 'atempo-sdk'
