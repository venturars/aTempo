import { compareText, formatDate, formatTime } from '../lang/format'
import { text } from '../lang/useText'

export const rosterNames = [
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
  'Victor Chang'
]

// Hora a la que suele escanear cada persona. El margen de tarde es 09:10.
const usualArrival: Record<string, string> = {
  'Diego Molero': '09:04',
  'Diego Torres': '08:56',
  'Ella Deyavorsky': '08:51',
  'Esther Patino': '08:57',
  'Jimena Duran': '08:58',
  'Jose Miguel': '09:02',
  'Luis Duque': '09:05',
  'Manuel Diaz': '08:54',
  'Maria Osipuk': '09:01',
  'Meghan Martin': '09:06',
  'Miguel Rodriguez': '09:08',
  'Raul Santamaria': '08:48',
  'Sergio Cortes': '09:03',
  'Sergio Moras': '09:00',
  'Victor Chang': '09:07'
}

// Cada día llega un par de minutos antes o después. Sigue entrando antes de las 09:10.
function arrivalThatDay(name: string, day: string): string {
  const base = usualArrival[name] ?? '09:00'
  const [hour, minute] = base.split(':').map(Number)
  const swing = ((name.length * 3 + Number(day) * 7) % 5) - 2
  const total = Math.min(9 * 60 + 9, Math.max(8 * 60 + 45, hour * 60 + minute + swing))
  const h = String(Math.floor(total / 60)).padStart(2, '0')
  const m = String(total % 60).padStart(2, '0')
  return `${h}:${m}`
}

// La fecha de la sesión de Hoy. Da su título y sus llegadas de ejemplo. Las marcas de Hoy
// se guardan con el id de la sesión de la API, no con este.
export const todaySessionId = '2026-11-11'

export const todayEntry = rosterNames.map((name) => {
  if (name === 'Meghan Martin') {
    return '—'
  }
  if (name === 'Miguel Rodriguez') {
    return '09:18'
  }
  if (name === 'Victor Chang') {
    return '09:14'
  }
  return arrivalThatDay(name, String(sessionDate(todaySessionId).getDate()))
})

// El id de una sesión es su fecha, «2026-11-10». Se lee como fecha local: con
// new Date('2026-11-10') sería medianoche en UTC y, al oeste de Greenwich, el día anterior.
export function sessionDate(id: string): Date {
  const [year, month, day] = id.split('-').map(Number)
  return new Date(year, month - 1, day)
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// Día corto de la semana: «Mar».
export function sessionShortWeekday(id: string): string {
  return capitalized(formatDate(sessionDate(id), { weekday: 'short' }))
}

// Día de la semana: «Martes».
export function sessionWeekday(id: string): string {
  return capitalized(formatDate(sessionDate(id), { weekday: 'long' }))
}

// Fecha de una sesión: «10 nov 2026».
export function sessionDateLabel(id: string): string {
  return formatDate(sessionDate(id), {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  })
}

// Título de una sesión: «Mar 10 nov 2026».
export function sessionTitle(id: string): string {
  return text('roster.sessionTitle', {
    weekday: sessionShortWeekday(id),
    date: sessionDateLabel(id)
  })
}

export function timeRangeLabel(range: string): string {
  const [start, end] = range.split('–')
  // Las sesiones del servidor solo traen la hora de inicio.
  if (end === undefined) return formatTime(start)
  return `${formatTime(start)}–${formatTime(end)}`
}

export function percentLabel(value: number): string {
  return text('roster.percent', { value })
}

const dashboardSessionId = todaySessionId

export function dashboardDate(): string {
  return sessionTitle(dashboardSessionId)
}

export function dashboardHeading(): string {
  return dashboardSessionId === todaySessionId ? text('roster.today') : text('roster.nextClass')
}

export const course = {
  name: 'AI Engineering',
  startsAt: '09:00',
  time: '09:00–18:00',
  room: 'Aula 3'
}

export type Attendance = 'presente' | 'retraso' | 'ausente' | 'pendiente'
export type SessionMarkBook = Record<string, Record<string, Attendance>>
export type JustKey = 'none' | 'pend' | 'ok' | 'no'
export type Phase = 'programada' | 'abierta' | 'cerrada' | 'cancelada'

export type RosterRow = {
  name: string
  time: string
  mark: Attendance
  just: JustKey
}

export type DemoCourse = {
  id: string
  name: string
}

export const demoCourses: DemoCourse[] = [
  { id: 'ai-engineering', name: 'AI Engineering' },
  { id: 'product-design', name: 'Product Design' }
]

export type ClassSession = {
  id: string
  time: string
  room: string
  courseId: string
  courseName: string
  state: 'Cerrada' | 'Cancelada'
  cancel: boolean
  rows: RosterRow[] | null
}

type SessionCourse = {
  courseId: string
  courseName: string
  time?: string
  room?: string
}

const defaultSessionCourse: SessionCourse = {
  courseId: demoCourses[0].id,
  courseName: demoCourses[0].name
}

export type HistoryEntry = RosterRow & {
  sessionId: string
  date: string
  sessionTime: string
}

const markRank: Record<Attendance | 'none', number> = {
  pendiente: 0,
  ausente: 1,
  retraso: 2,
  presente: 3,
  none: 3
}

function surnameOf(name: string): string {
  const parts = name.split(' ')
  return parts.length > 1 ? parts.slice(1).join(' ') : name
}

export function compareByName(a: string, b: string): number {
  return compareText(a, b)
}

export function compareStudentNames(a: string, b: string): number {
  const surname = (name: string): string => name.split(' ').slice(1).join(' ')
  return compareText(surname(a), surname(b)) || compareText(a, b)
}

export function compareStudents(
  a: { name: string; mark: Attendance | 'none' },
  b: { name: string; mark: Attendance | 'none' }
): number {
  const byMark = markRank[a.mark] - markRank[b.mark]
  if (byMark !== 0) {
    return byMark
  }
  const bySurname = compareText(surnameOf(a.name), surnameOf(b.name))
  if (bySurname !== 0) {
    return bySurname
  }
  return compareText(a.name, b.name)
}

function buildSession(
  id: string,
  late: Record<string, string>,
  absent: string[],
  just: Record<string, JustKey>,
  sessionCourse: SessionCourse = defaultSessionCourse
): ClassSession {
  const day = String(sessionDate(id).getDate())
  const rows = rosterNames.map((name) => {
    const lateTime = late[name]
    const isAbsent = absent.includes(name)
    const mark: Attendance = isAbsent ? 'ausente' : lateTime !== undefined ? 'retraso' : 'presente'
    const time = isAbsent ? '—' : (lateTime ?? arrivalThatDay(name, day))
    return {
      name,
      time,
      mark,
      just: isAbsent ? (just[name] ?? 'no') : 'none'
    }
  })
  const ordered = [...rows].sort(compareStudents)

  return {
    id,
    time: sessionCourse.time ?? course.time,
    room: sessionCourse.room ?? course.room,
    courseId: sessionCourse.courseId,
    courseName: sessionCourse.courseName,
    state: 'Cerrada',
    cancel: false,
    rows: ordered
  }
}

function markCancelled(session: ClassSession): ClassSession {
  return {
    ...session,
    state: 'Cancelada',
    cancel: true
  }
}

const coreClassSessions: ClassSession[] = [
  buildSession(
    '2026-11-10',
    { 'Diego Molero': '09:14', 'Miguel Rodriguez': '09:18', 'Victor Chang': '09:21' },
    ['Diego Torres'],
    { 'Diego Torres': 'pend' }
  ),
  buildSession('2026-11-09', { 'Miguel Rodriguez': '09:16' }, ['Meghan Martin', 'Esther Patino'], {
    'Meghan Martin': 'ok',
    'Esther Patino': 'no'
  }),
  buildSession(
    '2026-11-06',
    { 'Miguel Rodriguez': '09:23', 'Victor Chang': '09:17' },
    ['Luis Duque'],
    { 'Luis Duque': 'no' }
  ),
  buildSession('2026-11-05', { 'Sergio Cortes': '09:19' }, ['Meghan Martin'], {
    'Meghan Martin': 'pend'
  }),
  markCancelled(buildSession('2026-11-04', { 'Manuel Diaz': '09:15' }, [], {})),
  buildSession('2026-11-03', {}, [], {}),
  buildSession('2026-11-02', { 'Ella Deyavorsky': '09:13' }, [], {})
]

const sessionsListOnlyDemo: ClassSession[] = [
  buildSession('2026-11-01', { 'Maria Osipuk': '09:11' }, [], {}),
  buildSession(
    '2026-10-31',
    { 'Jimena Duran': '10:08' },
    [],
    {},
    {
      courseId: demoCourses[1].id,
      courseName: demoCourses[1].name,
      time: '10:00–14:00',
      room: 'Aula 2'
    }
  ),
  buildSession(
    '2026-10-30',
    {},
    ['Raul Santamaria'],
    { 'Raul Santamaria': 'no' },
    {
      courseId: demoCourses[1].id,
      courseName: demoCourses[1].name,
      time: '10:00–14:00',
      room: 'Aula 2'
    }
  ),
  buildSession('2026-10-29', { 'Sergio Moras': '09:12' }, [], {}),
  buildSession(
    '2026-10-28',
    { 'Jose Miguel': '10:05' },
    [],
    {},
    {
      courseId: demoCourses[1].id,
      courseName: demoCourses[1].name,
      time: '10:00–14:00',
      room: 'Aula 2'
    }
  ),
  buildSession('2026-10-27', {}, ['Manuel Diaz'], { 'Manuel Diaz': 'pend' }, defaultSessionCourse)
]

// Estadísticas, historial de alumnos y justificantes solo usan el curso principal.
export const classSessions: ClassSession[] = coreClassSessions

// Sesiones extra solo para la pestaña Sesiones (filtros, paginación y varios cursos).
export const sessionsListDemo: ClassSession[] = [...coreClassSessions, ...sessionsListOnlyDemo]

function initials(name: string): string {
  return name
    .split(' ')
    .map((word) => word[0] ?? '')
    .join('')
}

export function initialsOf(name: string): string {
  return initials(name)
}

export function rowsWithMarks(
  rows: RosterRow[] | null,
  saved: Record<string, Attendance> | undefined
): RosterRow[] {
  return (rows ?? []).map((row) => {
    const mark = saved?.[row.name]
    if (mark === undefined) {
      return row
    }
    // Un ausente no tiene hora de entrada.
    return { ...row, mark, time: mark === 'ausente' ? '—' : row.time }
  })
}

export function sessionCounts(rows: RosterRow[]): { p: number; r: number; a: number } {
  return {
    p: rows.filter((row) => row.mark === 'presente').length,
    r: rows.filter((row) => row.mark === 'retraso').length,
    a: rows.filter((row) => row.mark === 'ausente').length
  }
}

export type RiskNotice = {
  tone: 'warning' | 'info'
  label: string
  header: string
  explanation: string
}

// Dos faltas en las últimas cuatro sesiones. Una sola falta no basta.
export function absenceRisk(name: string, book: SessionMarkBook = {}): RiskNotice | null {
  const recent = studentHistory(name, book).slice(0, 4)
  const missed = recent.filter((entry) => entry.mark === 'ausente')
  if (missed.length < 2) {
    return null
  }
  return {
    tone: 'warning',
    label: text('roster.risk.absenceLabel'),
    header: text('roster.risk.absenceHeader'),
    explanation: text('roster.risk.absenceExplanation', { count: missed.length })
  }
}

// Dos llegadas tarde en las últimas cuatro sesiones. No es la misma pista que una falta.
export function lateRisk(name: string, book: SessionMarkBook = {}): RiskNotice | null {
  const recent = studentHistory(name, book).slice(0, 4)
  const late = recent.filter((entry) => entry.mark === 'retraso')
  if (late.length < 2) {
    return null
  }
  return {
    tone: 'info',
    label: text('roster.risk.lateLabel'),
    header: text('roster.risk.lateHeader'),
    explanation: text('roster.risk.lateExplanation', { count: late.length })
  }
}

export function studentRisk(name: string, book: SessionMarkBook = {}): RiskNotice | null {
  return absenceRisk(name, book) ?? lateRisk(name, book)
}

export type JustificationEntry = {
  sessionId: string
  sessionTime: string
  reason: string
  status: 'pend' | 'ok'
  name: string
}

const justificationReasons: Record<string, Record<string, string>> = {
  'Meghan Martin': {
    '2026-11-09': 'Visita médica',
    '2026-11-05': 'Cita familiar'
  },
  'Diego Torres': {
    '2026-11-10': 'Enfermedad'
  }
}

function justificationReason(name: string, sessionId: string): string {
  return (
    justificationReasons[name]?.[sessionId] ?? text('history.justifications.student.reasonFallback')
  )
}

export function studentJustifications(
  name: string,
  book: SessionMarkBook = {}
): JustificationEntry[] {
  return studentHistory(name, book)
    .filter((entry) => entry.just === 'pend' || entry.just === 'ok')
    .map((entry) => ({
      sessionId: entry.sessionId,
      sessionTime: entry.sessionTime,
      reason: justificationReason(name, entry.sessionId),
      status: entry.just === 'ok' ? 'ok' : 'pend',
      name
    }))
}

export function studentHistory(name: string, book: SessionMarkBook = {}): HistoryEntry[] {
  return classSessions.flatMap((session) => {
    if (session.rows === null || session.cancel) {
      return []
    }
    const row = session.rows.find((item) => item.name === name)
    if (row === undefined) {
      return []
    }
    return [
      {
        ...row,
        mark: book[session.id]?.[name] ?? row.mark,
        sessionId: session.id,
        date: session.id,
        sessionTime: session.time
      }
    ]
  })
}

export function studentSummary(
  name: string,
  book: SessionMarkBook = {}
): {
  pct: string
  late: number
  abs: number
} {
  const history = studentHistory(name, book)
  const late = history.filter((item) => item.mark === 'retraso').length
  const abs = history.filter((item) => item.mark === 'ausente').length
  const pct =
    history.length === 0
      ? '—'
      : percentLabel(Math.round(((history.length - abs) / history.length) * 100))

  return {
    pct,
    late,
    abs
  }
}
