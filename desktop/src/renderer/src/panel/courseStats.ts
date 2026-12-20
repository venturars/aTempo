import { clockTimeInSession, dayOf } from '../api/isoTime'
import type { AttendanceRecord, CourseStudent, Session } from '../api/contract'
import { markOf } from './apiValues'
import { classSessions, compareByName, rosterNames } from './roster'
import type { Attendance, SessionMarkBook } from './roster'

export type StatsCourse = { id: string; name: string }

export type StatsStudent = { id: string; name: string }

export type StatsRow = { mark: Attendance; time: string }

export type StatsSession = {
  id: string
  date: string
  time: string
  // Abierta: sale en el historial, pero no cuenta en el porcentaje.
  open: boolean
  // Cerrada: cuenta en el porcentaje y en los reconocimientos.
  held: boolean
  cancelled: boolean
  rows: Record<string, StatsRow>
}

export type CourseStats = {
  courseName: string
  students: StatsStudent[]
  sessions: StatsSession[]
}

export type StudentHistoryItem = StatsRow & {
  sessionId: string
  date: string
  sessionTime: string
}

export type StudentStats = {
  held: number
  recorded: number
  attended: number
  punctual: number
  late: number
  absent: number
  percent: number | null
  history: StudentHistoryItem[]
}

export function listStatsCourses(sessions: Session[]): StatsCourse[] {
  const names = new Map(sessions.map(({ courseId, courseName }) => [courseId, courseName]))
  return [...names]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => compareByName(a.name, b.name))
}

function rowsOf(session: Session, records: AttendanceRecord[]): Record<string, StatsRow> {
  return Object.fromEntries(
    records
      .filter((record) => record.status !== 'pending')
      .map((record) => [
        record.studentId,
        {
          mark: markOf(record.status),
          time: record.checkedInAt ? clockTimeInSession(record.checkedInAt, session) : '—'
        }
      ])
  )
}

// `sessions` son las del curso y `attendances` va por id de sesión.
export function buildCourseStats(
  sessions: Session[],
  students: CourseStudent[],
  attendances: Record<string, AttendanceRecord[]>
): CourseStats {
  const ordered = [...sessions].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
  return {
    courseName: ordered[0]?.courseName ?? '',
    students: students
      .map(({ studentId, name }) => ({ id: studentId, name }))
      .sort((a, b) => compareByName(a.name, b.name) || a.id.localeCompare(b.id)),
    sessions: ordered.map((session) => {
      const open = session.state === 'open'
      const held = session.state === 'closed'
      return {
        id: session.id,
        date: dayOf(session.startsAt),
        time: clockTimeInSession(session.startsAt, session),
        open,
        held,
        cancelled: session.state === 'cancelled',
        rows: open || held ? rowsOf(session, attendances[session.id] ?? []) : {}
      }
    })
  }
}

// El mismo modelo con los datos de ejemplo. El nombre hace de id.
// Las marcas guardadas en el panel tienen prioridad sobre las de la sesión.
export function buildDemoCourseStats(
  courseName: string,
  sessionMarks: SessionMarkBook = {}
): CourseStats {
  return {
    courseName,
    students: [...rosterNames].sort(compareByName).map((name) => ({ id: name, name })),
    sessions: [...classSessions].reverse().map((session) => ({
      id: session.id,
      date: session.id,
      time: session.time.split('–')[0],
      open: false,
      held: session.rows !== null && !session.cancel,
      cancelled: session.cancel,
      rows: Object.fromEntries(
        (session.rows ?? []).map(({ name, mark, time }) => [
          name,
          { mark: sessionMarks[session.id]?.[name] ?? mark, time }
        ])
      )
    }))
  }
}

// Las fechas civiles del curso, sin repetir y en orden.
export function listSessionDates(stats: CourseStats): string[] {
  return [...new Set(stats.sessions.map((session) => session.date))].sort()
}

// Con dos sesiones el mismo día, la hora de inicio las distingue.
export function sharesDate(stats: CourseStats, session: StatsSession): boolean {
  return stats.sessions.some((other) => other.id !== session.id && other.date === session.date)
}

// `dates` son las fechas elegidas; null son todas. El historial va de la más reciente
// a la más antigua.
export function getStudentStats(
  stats: CourseStats,
  studentId: string,
  dates: string[] | null
): StudentStats {
  const chosen = stats.sessions.filter((session) => dates === null || dates.includes(session.date))
  const held = chosen.filter((session) => session.held)
  const marks = held.flatMap((session) => session.rows[studentId]?.mark ?? [])
  const punctual = marks.filter((mark) => mark === 'presente').length
  const late = marks.filter((mark) => mark === 'retraso').length
  const attended = punctual + late
  return {
    held: held.length,
    recorded: marks.length,
    attended,
    punctual,
    late,
    absent: marks.filter((mark) => mark === 'ausente').length,
    percent: held.length === 0 ? null : Math.round((attended / held.length) * 100),
    history: chosen
      .filter((session) => session.open || session.held)
      .reverse()
      .map((session) => ({
        ...(session.rows[studentId] ?? { mark: 'pendiente', time: '—' }),
        sessionId: session.id,
        date: session.date,
        sessionTime: session.time
      }))
  }
}
