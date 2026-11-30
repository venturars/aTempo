import { expect, test, type Page } from '@playwright/test'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider
} from '@tanstack/react-router'
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { toPerson } from '../../web/src/admin/adminStore'
import { formatDate } from '../../web/src/admin/adminUi'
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
import {
  classSessions,
  sessionDateLabel,
  type ClassSession,
  type HistoryEntry,
  type RosterRow
} from '../src/renderer/src/panel/roster'
import { FakeAdminServer, localSeed } from './adminApiFake'

const total = 45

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
const sampleSession = classSessions[0]
const sampleRow: RosterRow = (sampleSession.rows ?? [])[0]

const sessions: ClassSession[] = ids.map((id) => ({ ...sampleSession, id }))

const history: HistoryEntry[] = ids.map((id) => ({
  ...sampleRow,
  sessionId: id,
  sessionTime: sampleSession.time
}))

const documents = sessions.map((session) => ({
  ...sampleRow,
  mark: 'ausente' as const,
  just: 'pend' as const,
  session
}))

const organization = {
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

const people = ids.map((_, index) => ({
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
  state: 'scheduled' as const
}))

const enrolled = ids.map((_, index) => ({
  ...samplePerson,
  id: `student-${index + 1}`,
  name: `Alumno ${index + 1}`
}))

const classes = ids.map((date) => ({ date, arrival: '08:58', status: 'presente' as const }))

const notices = ids.map((date) => ({
  email: 'ada.lopez@clase.test',
  kind: 'retraso' as const,
  date,
  arrival: '09:20',
  reason: '',
  attachmentName: ''
}))

function withRouter(element: ReactElement): ReactElement {
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
  return createElement(RouterContextProvider, { router }, element)
}

type PagedList = {
  name: string
  app: 'desktop' | 'web'
  render: () => ReactElement
  range: string
  navigation: string
  item: (index: number) => string
}

const lists: PagedList[] = [
  {
    name: 'sessions',
    app: 'desktop',
    render: () => createElement(SessionsTable, { sessions }),
    range: '1–20 de 45 sesiones',
    navigation: 'Páginas de sesiones',
    item: (index) => sessionDateLabel(ids[index])
  },
  {
    name: 'student-history',
    app: 'desktop',
    render: () => createElement(StudentHistory, { entries: history }),
    range: '1–20 de 45 sesiones',
    navigation: 'Páginas del historial',
    item: (index) => sessionDateLabel(ids[index])
  },
  {
    name: 'justifications',
    app: 'desktop',
    render: () => createElement(JustificationList, { documents, onOpen: () => undefined }),
    range: '1–20 de 45 justificantes',
    navigation: 'Páginas de justificantes',
    item: (index) => sessionDateLabel(ids[index])
  },
  {
    name: 'organization-courses',
    app: 'desktop',
    render: () => createElement(CourseOverview, { model: organization }),
    range: '1–20 de 45 cursos',
    navigation: 'Páginas de cursos',
    item: (index) => `>Curso ${index + 1}<`
  },
  {
    name: 'organization-students',
    app: 'desktop',
    render: () => createElement(ReviewStudents, { model: organization }),
    range: '1–20 de 45 alumnos',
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
    range: '1–20 de 45 personas',
    navigation: 'Páginas de personas',
    item: (index) => `>Persona ${index + 1}<`
  },
  {
    name: 'admin-courses',
    app: 'web',
    render: () => withRouter(createElement(CoursesTable, { courses, people, mine: false })),
    range: '1–20 de 45 cursos',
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
    range: '1–20 de 45 sesiones',
    navigation: 'Páginas de sesiones',
    item: (index) => `>${formatDate(ids[index])}<`
  },
  {
    name: 'admin-enrolled-students',
    app: 'web',
    render: () => createElement(EnrolledStudents, { students: enrolled }),
    range: '1–20 de 45 alumnos',
    navigation: 'Páginas de alumnos matriculados',
    item: (index) => `>Alumno ${index + 1}<`
  },
  {
    name: 'student-classes',
    app: 'web',
    render: () => createElement(ClassesTable, { history: classes }),
    range: '1–20 de 45 clases',
    navigation: 'Páginas de tus clases',
    item: (index) => formatShortDate(dateFromKey(ids[index]))
  },
  {
    name: 'student-notices',
    app: 'web',
    render: () => createElement(NoticesTable, { notices }),
    range: '1–20 de 45 avisos',
    navigation: 'Páginas de tus avisos',
    item: (index) => formatShortDate(dateFromKey(ids[index]))
  }
]

const styleFolders = {
  desktop: join(__dirname, '../out/renderer/assets'),
  web: join(__dirname, '../../web/dist/assets')
}

function useSpanish(): void {
  useLanguageStore.setState({ choice: 'es', lang: 'es', region: 'es-ES' })
  useWebLanguageStore.setState({ choice: 'es', lang: 'es', region: 'es-ES' })
}

function builtStyles(folder: string): string {
  const css = readdirSync(folder).find((file) => file.endsWith('.css'))
  if (css === undefined) {
    throw new Error(`No CSS in ${folder}: build the app first`)
  }
  return css
}

async function capture(page: Page, list: PagedList): Promise<void> {
  const folder = styleFolders[list.app]
  const html = renderToStaticMarkup(list.render())
  const file = join(folder, `pagination-${list.name}.html`)
  writeFileSync(
    file,
    `<!doctype html><html lang="es" data-theme="atempo-oscuro"><head><meta charset="utf-8">` +
      `<link rel="stylesheet" href="${builtStyles(folder)}"></head>` +
      `<body><main class="w-[56rem] bg-base-200 p-6">${html}</main></body></html>`
  )
  await page.goto(pathToFileURL(file).href)
  await page.evaluate(() => document.fonts.ready)
  await expect(page.locator('main')).toHaveScreenshot(`pagination-${list.name}.png`, {
    animations: 'disabled'
  })
}

test.describe('pagination of every list', () => {
  test.beforeEach(useSpanish)

  for (const list of lists) {
    test(`${list.name} shows the first 20 of 45 with the page buttons`, () => {
      const html = renderToStaticMarkup(list.render())

      expect(html).toContain(list.item(19))
      expect(html).not.toContain(list.item(20))
      expect(html).toContain(list.range)
      expect(html).toContain(`aria-label="${list.navigation}"`)
      expect(html).toMatch(/aria-current="page"[^>]*>1</)
      expect(html).toContain('aria-label="Página 3"')
      expect(html).not.toContain('aria-label="Página 4"')
    })
  }

  test('writes the desktop range and buttons in English', () => {
    useLanguageStore.setState({ choice: 'en', lang: 'en', region: 'en-GB' })
    const html = renderToStaticMarkup(createElement(CourseOverview, { model: organization }))

    expect(html).toContain('1–20 of 45 courses')
    expect(html).toContain('aria-label="Course pages"')
    expect(html).toContain('aria-label="Next page"')
    expect(html).toContain('aria-label="Page 3"')
  })

  test('writes the student web range and buttons in English', () => {
    useWebLanguageStore.setState({ choice: 'en', lang: 'en', region: 'en-GB' })
    const html = renderToStaticMarkup(createElement(ClassesTable, { history: classes }))

    expect(html).toContain('1–20 of 45 classes')
    expect(html).toContain('aria-label="Class pages"')
    expect(html).toContain('aria-label="Next page"')
    expect(html).toContain('aria-label="Page 3"')
  })

  test('matches each list with its pages', async ({ page }) => {
    test.skip(process.platform !== 'darwin', 'Las capturas de referencia son de macOS.')
    for (const list of lists) {
      await capture(page, list)
    }
  })
})
