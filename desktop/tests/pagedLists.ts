import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider
} from '@tanstack/react-router'
import { createElement, type ReactElement } from 'react'
import { toPerson } from '../../web/src/admin/adminStore'
import { CourseSessionsTable, EnrolledStudents } from '../../web/src/admin/CourseDetails'
import { CoursesTable } from '../../web/src/admin/CoursesScreen'
import { PeopleTable } from '../../web/src/admin/PeopleScreen'
import { useLanguageStore as useWebLanguageStore } from '../../web/src/lang/languageStore'
import { ClassesTable, NoticesTable } from '../../web/src/student/history/HistoryScreen'
import { dateFromKey, formatShortDate } from '../../web/src/student/studentDate'
import { useLanguageStore } from '../src/renderer/src/lang/languageStore'
import {
  CourseOverview,
  ReviewStudents
} from '../src/renderer/src/organization/OrganizationDashboardScreen'
import { organizationExample } from '../src/renderer/src/organization/organizationExample'
import { JustificationList } from '../src/renderer/src/panel/JustificationAccess'
import { SessionsTable } from '../src/renderer/src/panel/SessionsTable'
import { StudentHistory } from '../src/renderer/src/panel/StudentHistory'
import { StudentJustifications } from '../src/renderer/src/panel/StudentJustifications'
import {
  classSessions,
  sessionDateLabel,
  type ClassSession,
  type HistoryEntry,
  type JustificationEntry,
  type RosterRow
} from '../src/renderer/src/panel/roster'
import { FakeAdminServer, localSeed } from './adminApiFake'

// Las listas paginadas con 25 elementos, para las pruebas de marcado y las capturas.

const total = 25

function dayIds(): string[] {
  return Array.from({ length: total }, (_, index) => {
    const day = new Date(2026, 8, 1 + index)
    return [
      day.getFullYear(),
      String(day.getMonth() + 1).padStart(2, '0'),
      String(day.getDate()).padStart(2, '0')
    ].join('-')
  })
}

const ids = dayIds()

// La administración sin proveedor de idioma escribe las fechas como useAdminDate en es-ES.
function adminDate(date: string): string {
  return new Intl.DateTimeFormat('es-ES', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${date}T12:00:00Z`)
  )
}
const sampleSession = classSessions[0]
const sampleRow: RosterRow = (sampleSession.rows ?? [])[0]

const sessions: ClassSession[] = ids.map((id) => ({ ...sampleSession, id }))

const history: HistoryEntry[] = ids.map((id) => ({
  ...sampleRow,
  sessionId: id,
  sessionTime: sampleSession.time
}))

const studentJustificationRows: JustificationEntry[] = ids.map((id, index) => ({
  name: 'Alumno demo',
  sessionId: id,
  sessionTime: sampleSession.time,
  reason: `Motivo ${index + 1}`,
  status: index % 2 === 0 ? 'ok' : 'pend'
}))

const documents = sessions.map((session) => ({
  ...sampleRow,
  mark: 'ausente' as const,
  just: 'pend' as const,
  session
}))

export const organization = {
  ...organizationExample,
  courses: ids.map((_, index) => ({
    ...organizationExample.courses[0],
    id: `course-${index + 1}`,
    name: `Curso ${index + 1}`
  })),
  students: ids.map((_, index) => ({
    ...organizationExample.students[0],
    id: `student-${index + 1}`,
    name: `Alumno ${index + 1}`
  }))
}

// El store de administración empieza vacío: los ejemplos salen de la API falsa de las pruebas.
const adminServer = new FakeAdminServer()
const adminOrganization = adminServer.organization.id
const samplePerson = toPerson(adminServer.people[0])
const sampleCourse = localSeed().courses[0]

export const people = ids.map((_, index) => ({
  ...samplePerson,
  id: `person-${index + 1}`,
  name: `Persona ${index + 1}`,
  email: `persona${index + 1}@clase.test`
}))

const courses = ids.map((_, index) => ({
  ...sampleCourse,
  id: `course-${index + 1}`,
  name: `Curso ${index + 1}`
}))

const courseSessions = ids.map((date, index) => ({
  id: `session-${index + 1}`,
  organizationId: adminOrganization,
  courseId: sampleCourse.id,
  date,
  startsAt: '09:00',
  endsAt: '10:00',
  room: 'Aula 1',
  version: 1,
  state: 'scheduled' as const
}))

const enrolled = ids.map((_, index) => ({
  ...samplePerson,
  id: `student-${index + 1}`,
  name: `Alumno ${index + 1}`
}))

export const classes = ids.map((date) => ({
  sessionId: `session-${date}`,
  date,
  arrival: '08:58',
  status: 'presente' as const
}))

const notices = ids.map((date) => ({
  id: `aviso-${date}`,
  kind: 'late' as const,
  date,
  arrivalTime: '09:20',
  reason: null,
  createdAt: `${date}T09:00:00.000Z`
}))

function withRouter(element: ReactElement): ReactElement {
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
  return createElement(RouterContextProvider, { router }, element)
}

export type PagedList = {
  name: string
  app: 'desktop' | 'web'
  render: () => ReactElement
  range: string
  navigation: string
  item: (index: number) => string
}

export const lists: PagedList[] = [
  {
    name: 'sessions',
    app: 'desktop',
    render: () => createElement(SessionsTable, { sessions }),
    range: '1–10 de 25 sesiones',
    navigation: 'Páginas de sesiones',
    item: (index) => sessionDateLabel(ids[index])
  },
  {
    name: 'student-history',
    app: 'desktop',
    render: () => createElement(StudentHistory, { entries: history }),
    range: '1–10 de 25 sesiones',
    navigation: 'Páginas del historial',
    item: (index) => sessionDateLabel(ids[index])
  },
  {
    name: 'student-justifications',
    app: 'desktop',
    render: () => createElement(StudentJustifications, { entries: studentJustificationRows }),
    range: '1–10 de 25 justificantes',
    navigation: 'Páginas de justificantes del alumno',
    item: (index) => `Motivo ${index + 1}`
  },
  {
    name: 'justifications',
    app: 'desktop',
    render: () => createElement(JustificationList, { documents, onOpen: () => undefined }),
    range: '1–10 de 25 justificantes',
    navigation: 'Páginas de justificantes',
    item: (index) => sessionDateLabel(ids[index])
  },
  {
    name: 'organization-courses',
    app: 'desktop',
    render: () => createElement(CourseOverview, { model: organization }),
    range: '1–10 de 25 cursos',
    navigation: 'Páginas de cursos',
    item: (index) => `>Curso ${index + 1}<`
  },
  {
    name: 'organization-students',
    app: 'desktop',
    render: () => createElement(ReviewStudents, { model: organization }),
    range: '1–10 de 25 alumnos',
    navigation: 'Páginas de alumnos',
    item: (index) => `>Alumno ${index + 1}<`
  },
  {
    name: 'admin-people',
    app: 'web',
    render: () =>
      createElement(PeopleTable, {
        people,
        currentPersonId: null,
        onEdit: () => undefined,
        onDelete: () => undefined
      }),
    range: '1–10 de 25 personas',
    navigation: 'Páginas de personas',
    item: (index) => `>Persona ${index + 1}<`
  },
  {
    name: 'admin-courses',
    app: 'web',
    render: () => withRouter(createElement(CoursesTable, { courses, people, mine: false })),
    range: '1–10 de 25 cursos',
    navigation: 'Páginas de cursos',
    item: (index) => `>Curso ${index + 1}<`
  },
  {
    name: 'admin-course-sessions',
    app: 'web',
    render: () =>
      withRouter(
        createElement(CourseSessionsTable, {
          courseId: sampleCourse.id,
          sessions: courseSessions,
          readOnly: false
        })
      ),
    range: '1–10 de 25 sesiones',
    navigation: 'Páginas de sesiones',
    item: (index) => `>${adminDate(ids[index])}<`
  },
  {
    name: 'admin-enrolled-students',
    app: 'web',
    render: () => createElement(EnrolledStudents, { students: enrolled }),
    range: '1–10 de 25 alumnos',
    navigation: 'Páginas de alumnos matriculados',
    item: (index) => `>Alumno ${index + 1}<`
  },
  {
    name: 'student-classes',
    app: 'web',
    render: () => createElement(ClassesTable, { history: classes }),
    range: '1–10 de 25 clases',
    navigation: 'Páginas de tus clases',
    item: (index) => formatShortDate(dateFromKey(ids[index]))
  },
  {
    name: 'student-notices',
    app: 'web',
    render: () => createElement(NoticesTable, { notices }),
    range: '1–10 de 25 avisos',
    navigation: 'Páginas de tus avisos',
    item: (index) => formatShortDate(dateFromKey(ids[index]))
  }
]

export function useSpanish(): void {
  useLanguageStore.setState({ choice: 'es', lang: 'es', region: 'es-ES' })
  useWebLanguageStore.setState({ choice: 'es', lang: 'es', region: 'es-ES' })
}
