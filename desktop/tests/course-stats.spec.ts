import { expect, test } from '@playwright/test'
import type {
  AttendanceRecord,
  CourseStudent,
  Session,
  SessionState
} from '../src/renderer/src/api/contract'
import {
  buildCourseStats,
  getStudentStats,
  listSessionDates,
  listStatsCourses
} from '../src/renderer/src/panel/courseStats'
import {
  buildCourseTrendInput,
  hasEnoughData,
  pseudonymizeInput,
  MIN_TREND_RECORDS
} from '../src/renderer/src/panel/trends'

const timeZone = 'Europe/Madrid'

function session(id: string, startsAt: string, state: SessionState, courseId = 'c1'): Session {
  return {
    id,
    courseId,
    courseName: 'Matemáticas',
    startsAt,
    endsAt: startsAt,
    room: 'A1',
    state,
    lateMinutes: 10,
    timeZone
  }
}

function record(studentId: string, status: AttendanceRecord['status']): AttendanceRecord {
  return {
    studentId,
    name: studentId,
    status,
    checkedInAt: null,
    updatedBy: null,
    updatedAt: null,
    reason: null
  }
}

const students: CourseStudent[] = [
  { studentId: 's1', name: 'Ana López' },
  { studentId: 's2', name: 'Bruno Ruiz' }
]

test.describe('porcentaje y registros por sesión', () => {
  test('cuenta presentes y tardes solo entre las sesiones cerradas (escenario 2)', () => {
    const sessions = [
      session('closed-1', '2026-11-02T09:00:00Z', 'closed'),
      session('closed-2', '2026-11-03T09:00:00Z', 'closed'),
      session('open-1', '2026-11-04T09:00:00Z', 'open'),
      session('scheduled-1', '2026-11-05T09:00:00Z', 'scheduled')
    ]
    const attendances = {
      'closed-1': [record('s1', 'present')],
      'closed-2': [record('s1', 'late')],
      'open-1': [record('s1', 'absent')],
      'scheduled-1': []
    }
    const stats = buildCourseStats(sessions, students, attendances)
    const result = getStudentStats(stats, 's1', null)

    expect(result.held).toBe(2)
    expect(result.attended).toBe(2)
    expect(result.percent).toBe(100)
    // La abierta aparece en el historial, pero no entra en el porcentaje.
    expect(result.history.map((item) => item.sessionId)).toEqual(['open-1', 'closed-2', 'closed-1'])
  })

  test('sin sesiones cerradas el porcentaje es null', () => {
    const stats = buildCourseStats([session('open-1', '2026-11-04T09:00:00Z', 'open')], students, {
      'open-1': [record('s1', 'present')]
    })
    expect(getStudentStats(stats, 's1', null).percent).toBeNull()
  })

  test('una sesión cerrada sin registro de un alumno cuenta en su porcentaje (CB-06)', () => {
    const stats = buildCourseStats(
      [
        session('closed-1', '2026-11-02T09:00:00Z', 'closed'),
        session('closed-2', '2026-11-03T09:00:00Z', 'closed')
      ],
      students,
      { 'closed-1': [record('s1', 'present')], 'closed-2': [] }
    )
    const result = getStudentStats(stats, 's1', null)

    expect(result.held).toBe(2)
    expect(result.recorded).toBe(1)
    expect(result.percent).toBe(50)
    expect(result.history.find((item) => item.sessionId === 'closed-2')?.mark).toBe('pendiente')
  })

  test('los pending no crean fila', () => {
    const stats = buildCourseStats(
      [session('closed-1', '2026-11-02T09:00:00Z', 'closed')],
      students,
      { 'closed-1': [record('s1', 'pending')] }
    )
    expect(stats.sessions[0].rows).toEqual({})
  })
})

test.describe('alumnos homónimos', () => {
  test('separa cada alumno por studentId en la tabla y en la ficha (escenario 3)', () => {
    const twins: CourseStudent[] = [
      { studentId: 's1', name: 'Carla Pérez' },
      { studentId: 's2', name: 'Carla Pérez' }
    ]
    const stats = buildCourseStats(
      [
        session('closed-1', '2026-11-02T09:00:00Z', 'closed'),
        session('closed-2', '2026-11-03T09:00:00Z', 'closed')
      ],
      twins,
      {
        'closed-1': [record('s1', 'present'), record('s2', 'absent')],
        'closed-2': [record('s1', 'absent'), record('s2', 'present')]
      }
    )

    expect(stats.students.map((student) => student.id)).toEqual(['s1', 's2'])
    expect(getStudentStats(stats, 's1', null).percent).toBe(50)
    expect(getStudentStats(stats, 's2', null).percent).toBe(50)
    expect(getStudentStats(stats, 's1', null).history[0].mark).toBe('ausente')
    expect(getStudentStats(stats, 's2', null).history[0].mark).toBe('presente')
  })
})

test.describe('filtro de fechas y cursos', () => {
  test('dos sesiones el mismo día quedan como fechas repetidas en la lista de fechas', () => {
    const stats = buildCourseStats(
      [
        session('closed-1', '2026-11-02T08:00:00Z', 'closed'),
        session('closed-2', '2026-11-02T16:00:00Z', 'closed'),
        session('closed-3', '2026-11-03T08:00:00Z', 'closed')
      ],
      students,
      {}
    )
    expect(listSessionDates(stats)).toEqual(['2026-11-02', '2026-11-03'])
  })

  test('el filtro de fechas limita porcentaje e historial', () => {
    const stats = buildCourseStats(
      [
        session('closed-1', '2026-11-02T09:00:00Z', 'closed'),
        session('closed-2', '2026-11-03T09:00:00Z', 'closed')
      ],
      students,
      { 'closed-1': [record('s1', 'present')], 'closed-2': [record('s1', 'absent')] }
    )
    const result = getStudentStats(stats, 's1', ['2026-11-02'])
    expect(result.held).toBe(1)
    expect(result.percent).toBe(100)
    expect(result.history.map((item) => item.sessionId)).toEqual(['closed-1'])
  })

  test('lista solo los cursos con sesiones, ordenados por nombre', () => {
    const courses = listStatsCourses([
      { ...session('a', '2026-11-02T09:00:00Z', 'closed', 'c2'), courseName: 'Tutoría' },
      { ...session('b', '2026-11-02T09:00:00Z', 'closed', 'c1'), courseName: 'Matemáticas' },
      { ...session('c', '2026-11-03T09:00:00Z', 'closed', 'c2'), courseName: 'Tutoría' }
    ])
    expect(courses).toEqual([
      { id: 'c1', name: 'Matemáticas' },
      { id: 'c2', name: 'Tutoría' }
    ])
  })

  test('sin sesiones, sin alumnos o sin datos da un estado vacío sin error (CB-01)', () => {
    const stats = buildCourseStats([], [], {})
    expect(stats.sessions).toEqual([])
    expect(listSessionDates(stats)).toEqual([])
    expect(getStudentStats(stats, 's1', null).percent).toBeNull()
  })
})

test.describe('Tendencias: datos enviados', () => {
  test('exige cuatro sesiones cerradas con registros para la clase (escenario 6)', () => {
    const sessions = [1, 2, 3].map((n) =>
      session(`closed-${n}`, `2026-11-0${n}T09:00:00Z`, 'closed')
    )
    const attendances = Object.fromEntries(sessions.map((s) => [s.id, [record('s1', 'present')]]))
    const three = buildCourseTrendInput(
      { scope: 'class' },
      buildCourseStats(sessions, students, attendances)
    )
    expect(hasEnoughData(three)).toBe(false)

    const four = [...sessions, session('closed-4', '2026-11-04T09:00:00Z', 'closed')]
    const fourAttendances = { ...attendances, 'closed-4': [record('s2', 'late')] }
    const enough = buildCourseTrendInput(
      { scope: 'class' },
      buildCourseStats(four, students, fourAttendances)
    )
    expect(hasEnoughData(enough)).toBe(true)
    expect(MIN_TREND_RECORDS).toBe(4)
  })

  test('exige cuatro registros para un alumno', () => {
    const sessions = [1, 2, 3].map((n) =>
      session(`closed-${n}`, `2026-11-0${n}T09:00:00Z`, 'closed')
    )
    const stats = buildCourseStats(
      sessions,
      students,
      Object.fromEntries(sessions.map((s) => [s.id, [record('s1', 'present')]]))
    )
    expect(hasEnoughData(buildCourseTrendInput({ scope: 'student', student: 's1' }, stats))).toBe(
      false
    )
  })

  test('usa solo sesiones cerradas y no aplica el filtro de fechas', () => {
    const stats = buildCourseStats(
      [
        session('closed-1', '2026-11-02T09:00:00Z', 'closed'),
        session('open-1', '2026-11-03T09:00:00Z', 'open')
      ],
      students,
      { 'closed-1': [record('s1', 'present')], 'open-1': [record('s1', 'absent')] }
    )
    const input = buildCourseTrendInput({ scope: 'class' }, stats)
    expect(input.records.map((item) => item.session)).toEqual(['closed-1'])
  })

  test('el cuerpo solo lleva alias, fechas y estados, sin studentId ni sesiones (escenario 5, RNF-01)', () => {
    const sessions = [1, 2, 3, 4].map((n) =>
      session(`closed-${n}`, `2026-11-0${n}T09:00:00Z`, 'closed')
    )
    const stats = buildCourseStats(
      sessions,
      students,
      Object.fromEntries(
        sessions.map((s) => [s.id, [record('s1', 'present'), record('s2', 'late')]])
      )
    )
    const { input, aliasMap } = pseudonymizeInput(
      buildCourseTrendInput({ scope: 'class' }, stats),
      stats.students.map((student) => student.id)
    )
    const body = JSON.stringify(input)

    expect(aliasMap).toEqual({ 'alumno 1': 's1', 'alumno 2': 's2' })
    expect(input.records[0]).toEqual({ student: 'alumno 1', date: '2026-11-01', status: 'present' })
    expect(Object.keys(input.records[0]).sort()).toEqual(['date', 'status', 'student'])
    expect(body).not.toContain('s1"')
    expect(body).not.toContain('closed-')
    expect(body).not.toContain('Ana')
  })
})
