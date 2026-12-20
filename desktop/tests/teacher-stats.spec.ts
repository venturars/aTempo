import { expect, test, type Page } from '@playwright/test'
import es from '../src/renderer/src/locales/es.json'
import { teacherDemoAccount } from '../src/renderer/src/login/teacherDemoAccount'
import { launchHiddenElectron } from './helpers/electron'
import {
  startRouterStub,
  withRouterUrl,
  type RouterReply,
  type RouterRequest
} from './noticeRouterStub'

test.skip(process.platform !== 'darwin', 'The hidden Electron harness is available on macOS only.')

const courseId = 'course-stats-ai'
const courseName = 'Ingeniería de IA'

const sessions = [
  {
    id: 'stats-closed-1',
    courseId,
    courseName,
    startsAt: '2026-11-02T08:00:00.000Z',
    endsAt: '2026-11-02T10:00:00.000Z',
    room: 'Aula 1',
    state: 'closed',
    lateMinutes: 10
  },
  {
    id: 'stats-closed-2',
    courseId,
    courseName,
    startsAt: '2026-11-03T08:00:00.000Z',
    endsAt: '2026-11-03T10:00:00.000Z',
    room: 'Aula 1',
    state: 'closed',
    lateMinutes: 10
  },
  {
    id: 'stats-open-3',
    courseId,
    courseName,
    startsAt: '2026-11-04T08:00:00.000Z',
    endsAt: '2026-11-04T10:00:00.000Z',
    room: 'Aula 1',
    state: 'open',
    lateMinutes: 10
  }
]

const students = [
  { studentId: 'stats-s1', name: 'Ana López' },
  { studentId: 'stats-s2', name: 'Bruno Ruiz' }
]

const attendances: Record<string, unknown[]> = {
  'stats-closed-1': [
    {
      studentId: 'stats-s1',
      name: 'Ana López',
      status: 'present',
      checkedInAt: '2026-11-02T08:03:00.000Z',
      updatedBy: null,
      updatedAt: null,
      reason: null
    },
    {
      studentId: 'stats-s2',
      name: 'Bruno Ruiz',
      status: 'late',
      checkedInAt: '2026-11-02T08:20:00.000Z',
      updatedBy: null,
      updatedAt: null,
      reason: null
    }
  ],
  'stats-closed-2': [
    {
      studentId: 'stats-s1',
      name: 'Ana López',
      status: 'absent',
      checkedInAt: null,
      updatedBy: null,
      updatedAt: null,
      reason: null
    },
    {
      studentId: 'stats-s2',
      name: 'Bruno Ruiz',
      status: 'present',
      checkedInAt: '2026-11-03T08:01:00.000Z',
      updatedBy: null,
      updatedAt: null,
      reason: null
    }
  ],
  'stats-open-3': []
}

const notices = [
  {
    id: 'stats-notice-1',
    courseId,
    courseName,
    studentId: 'stats-s1',
    studentName: 'Ana López',
    kind: 'late',
    date: '2026-11-03',
    arrivalTime: '08:25',
    reason: 'Tren retrasado',
    createdAt: '2026-11-03T07:50:00.000Z'
  }
]

type Mode = 'ok' | 'attendance-fail-first'

// Cuenta las lecturas de asistencia para simular un fallo que se recupera al reintentar.
function answer(
  request: RouterRequest,
  mode: Mode,
  attendanceReads: { count: number }
): RouterReply {
  if (request.path === '/sessions') return { status: 200, body: sessions }
  if (request.path === `/courses/${courseId}/students`) return { status: 200, body: students }
  if (request.path === `/courses/${courseId}/notices`) return { status: 200, body: notices }
  const match = /^\/sessions\/([^/]+)\/attendances$/.exec(request.path)
  if (match) {
    attendanceReads.count += 1
    if (mode === 'attendance-fail-first' && attendanceReads.count === 1)
      return { status: 503, body: { code: 'SERVICE_UNAVAILABLE' } }
    return { status: 200, body: attendances[match[1]] ?? [] }
  }
  return { status: 404, body: {} }
}

async function withTeacherStats(
  mode: Mode,
  run: (window: Page, requests: RouterRequest[]) => Promise<void>
): Promise<void> {
  const attendanceReads = { count: 0 }
  const stub = await startRouterStub((request) => answer(request, mode, attendanceReads))
  try {
    await withRouterUrl(stub.url, async () => {
      const app = await launchHiddenElectron(['--api-transport=http'])
      try {
        const window = await app.firstWindow()
        await expect(window.getByRole('button', { name: 'Entrar' })).toBeVisible()
        await window.getByLabel(es.login.form.email, { exact: true }).fill(teacherDemoAccount.email)
        await window
          .getByLabel(es.login.form.password, { exact: true })
          .fill(teacherDemoAccount.password)
        await window.getByRole('button', { name: es.login.form.submit, exact: true }).click()
        await expect(
          window.getByRole('button', { name: es.login.form.submit, exact: true })
        ).toBeHidden()
        await window.evaluate(() => {
          globalThis.location.hash = '#/teacher/panel'
        })
        await window.getByRole('button', { name: es.panel.nav.stats }).first().click()
        await run(window, stub.requests)
      } finally {
        await app.close()
      }
    })
  } finally {
    await stub.close()
  }
}

test('muestra alumnos y sesiones del router, y pide asistencia de las sesiones cerradas y abiertas (escenario 1, 2)', async () => {
  await withTeacherStats('ok', async (window, requests) => {
    const grid = window.getByRole('region', { name: es.stats.grid.label })
    await expect(grid).toContainText('Ana López')
    await expect(grid).toContainText('Bruno Ruiz')
    await expect(window.getByRole('combobox')).toContainText(courseName)

    const attendanceReads = requests
      .map((request) => request.path)
      .filter((path) => path.endsWith('/attendances'))
    // La abierta sale en el historial, así que también se pide; la programada no.
    expect(attendanceReads.sort()).toEqual([
      '/sessions/stats-closed-1/attendances',
      '/sessions/stats-closed-2/attendances',
      '/sessions/stats-open-3/attendances'
    ])
  })
})

test('abre la ficha desde el nombre con avisos del router (escenario 7)', async () => {
  await withTeacherStats('ok', async (window, requests) => {
    await window.getByRole('button', { name: 'Ana López' }).first().click()
    await expect(window.getByText('Tren retrasado')).toBeVisible()
    expect(requests.some((request) => request.path === `/courses/${courseId}/notices`)).toBe(true)
  })
})

test('muestra el error de la tabla y recarga al reintentar (escenario 8, CB-02)', async () => {
  await withTeacherStats('attendance-fail-first', async (window) => {
    await expect(window.getByRole('alert')).toBeVisible()
    await window.getByRole('button', { name: es.stats.retry }).click()
    const grid = window.getByRole('region', { name: es.stats.grid.label })
    await expect(grid).toContainText('Ana López')
  })
})
