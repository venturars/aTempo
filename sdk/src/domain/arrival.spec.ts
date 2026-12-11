import type { AppError } from '../shared/app-error'
import type { Result } from '../shared/result'
import { registerArrival } from './arrival'
import {
  createPendingRecord,
  type AttendanceRecord,
  type ClassStudent,
} from './attendance-record'
import type { ClassSession } from './class-session'

const students: ClassStudent[] = [
  { studentId: 'student-1', name: 'Ada López', email: 'ada.lopez@clase.test' },
  { studentId: 'student-2', name: 'Bruno Ruiz', email: 'bruno@clase.test' },
]

// Inicio a las 10:00:00 con diez minutos de margen: presente hasta las 10:10:00 incluida.
const session: ClassSession = {
  id: 'session-1',
  courseId: 'course-1',
  courseName: 'Inglés B1',
  startsAt: '2026-12-10T10:00:00.000Z',
  endsAt: '2026-12-10T11:00:00.000Z',
  room: 'Aula 1',
  state: 'open',
  lateMinutes: 10,
}

const limit = Date.parse('2026-12-10T10:10:00.000Z')

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected a value, got ${result.error.message}`)
  }
  return result.value
}

function errorOf<T>(result: Result<T>): AppError {
  if (result.ok) {
    throw new Error('expected an error, got a value')
  }
  return result.error
}

function arrivalAt(now: number, email = 'ada.lopez@clase.test') {
  return registerArrival({
    session,
    students,
    email,
    existing: undefined,
    now,
  })
}

describe('registerArrival', () => {
  it('marca presente la llegada en el límite, ese instante incluido', () => {
    const arrival = valueOf(arrivalAt(limit))

    expect(arrival.record.status).toBe('present')
  })

  it('marca presente una llegada antes del inicio', () => {
    const arrival = valueOf(arrivalAt(limit - 15 * 60000))

    expect(arrival.record.status).toBe('present')
  })

  it('marca tarde la llegada un milisegundo después del límite', () => {
    const arrival = valueOf(arrivalAt(limit + 1))

    expect(arrival.record.status).toBe('late')
  })

  it('guarda la hora de llegada, el alumno como autor y crea el registro', () => {
    const arrival = valueOf(arrivalAt(limit))

    expect(arrival.created).toBe(true)
    expect(arrival.record).toStrictEqual({
      studentId: 'student-1',
      name: 'Ada López',
      status: 'present',
      checkedInAt: '2026-12-10T10:10:00.000Z',
      updatedBy: 'student-1',
      updatedAt: '2026-12-10T10:10:00.000Z',
      reason: null,
    })
  })

  it('devuelve STUDENT_NOT_ENROLLED si el correo no es de la clase', () => {
    const error = errorOf(arrivalAt(limit, 'otra@clase.test'))

    expect(error.code).toBe('NOT_FOUND')
    expect(error.reason).toBe('STUDENT_NOT_ENROLLED')
  })

  it('reconoce el correo con espacios y mayúsculas', () => {
    const arrival = valueOf(arrivalAt(limit, '  ADA.Lopez@Clase.test '))

    expect(arrival.record.studentId).toBe('student-1')
  })

  it('devuelve el registro existente sin cambios y con created falso', () => {
    const existing: AttendanceRecord = {
      ...createPendingRecord(students[0]!),
      status: 'late',
      checkedInAt: '2026-12-10T10:30:00.000Z',
      updatedBy: 'student-1',
      updatedAt: '2026-12-10T10:30:00.000Z',
    }

    const arrival = valueOf(
      registerArrival({
        session,
        students,
        email: 'ada.lopez@clase.test',
        existing,
        now: limit,
      }),
    )

    expect(arrival.created).toBe(false)
    expect(arrival.record).toBe(existing)
  })

  it('sustituye un registro pendiente por la llegada', () => {
    const pending = createPendingRecord(students[0]!)

    const arrival = valueOf(
      registerArrival({
        session,
        students,
        email: 'ada.lopez@clase.test',
        existing: pending,
        now: limit,
      }),
    )

    expect(arrival.created).toBe(true)
    expect(arrival.record.status).toBe('present')
  })
})
