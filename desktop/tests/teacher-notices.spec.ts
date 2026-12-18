import { expect, test, type Page } from '@playwright/test'
import { localDay } from '../src/renderer/src/api/isoTime'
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

const noticesPath = '/courses/course-ai-engineering/notices'
const createdAt = `${localDay()}T08:55:00.000Z`
const notices = [
  {
    id: 'notice-late',
    courseName: 'Ingeniería de IA',
    studentName: 'Ada López',
    kind: 'late',
    date: localDay(),
    arrivalTime: '09:20',
    reason: 'Tren retrasado',
    createdAt
  },
  {
    id: 'notice-absence',
    courseName: 'Ingeniería de IA',
    studentName: 'Diego Molero',
    kind: 'absence',
    date: localDay(),
    arrivalTime: null,
    reason: null,
    createdAt
  }
]

// Hoy sin sesión abierta: solo importan los avisos de la clase.
type ReadMode = 'ok' | 'fail-first' | 'forbidden' | 'demo-session'

function answer(request: RouterRequest, reads: number, mode: ReadMode): RouterReply {
  if (request.path === '/sessions')
    return {
      status: 200,
      body:
        mode === 'demo-session'
          ? [
              {
                id: 'demo-session',
                courseId: 'course-ai-engineering',
                courseName: 'Ingeniería de IA',
                startsAt: new Date().toISOString(),
                endsAt: new Date(Date.now() + 3600000).toISOString(),
                room: 'Aula',
                state: 'scheduled',
                lateMinutes: 10
              }
            ]
          : []
    }
  if (mode === 'demo-session' && request.path === '/courses/course-ai-engineering/students')
    return { status: 200, body: [] }
  if (mode === 'demo-session' && request.path === '/sessions/demo-session/attendances')
    return { status: 200, body: [] }
  if (request.path !== noticesPath) return { status: 404, body: {} }
  if (mode === 'forbidden') return { status: 403, body: { code: 'FORBIDDEN' } }
  if (mode === 'fail-first' && reads === 1)
    return { status: 503, body: { code: 'SERVICE_UNAVAILABLE' } }
  return { status: 200, body: notices }
}

async function withTeacherPanel(
  mode: ReadMode,
  run: (window: Page, requests: RouterRequest[]) => Promise<void>
): Promise<void> {
  const stub = await startRouterStub((request, attempt) => answer(request, attempt, mode))
  try {
    await withRouterUrl(stub.url, async () => {
      const app = await launchHiddenElectron(['--api-transport=http'])
      try {
        const window = await app.firstWindow()
        await expect(window.getByRole('button', { name: 'Entrar' })).toBeVisible()
        // El panel pide avisos con la sesión del profesor: sin entrar, el router responde 401.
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
        await expect(window.getByRole('heading', { level: 1, name: 'Hoy' })).toBeVisible()
        await run(window, stub.requests)
      } finally {
        await app.close()
      }
    })
  } finally {
    await stub.close()
  }
}

async function expectNoticeRows(window: Page): Promise<void> {
  const card = window.getByRole('region', { name: es.panel.notices.title })
  await expect(card).toContainText('Ada López')
  await expect(card).toContainText(es.panel.notices.kind.late)
  await expect(card).toContainText('Llega a las 09:20')
  await expect(card).toContainText('Tren retrasado')
  await expect(card).toContainText('Diego Molero')
  await expect(card).toContainText(es.panel.notices.kind.absence)
}

test('lists the class notices after reload', async () => {
  await withTeacherPanel('ok', async (window, requests) => {
    await expectNoticeRows(window)
    await window.reload()
    await expect(window.getByRole('heading', { level: 1, name: 'Hoy' })).toBeVisible()
    await expectNoticeRows(window)
    const reads = requests.filter((request) => request.path === noticesPath)
    expect(reads.length).toBeGreaterThanOrEqual(2)
  })
})

test('lists demo notices when Today has a session', async () => {
  await withTeacherPanel('demo-session', async (window, requests) => {
    await expect(window.getByRole('button', { name: 'Abrir lista' })).toBeVisible()
    await expectNoticeRows(window)
    expect(requests.some((request) => request.path === noticesPath)).toBe(true)
  })
})

test('shows a read error apart from an empty list and retries', async () => {
  await withTeacherPanel('fail-first', async (window) => {
    const card = window.getByRole('region', { name: es.panel.notices.title })
    await expect(card.getByRole('alert')).toContainText(es.panel.notices.error)
    await expect(card).not.toContainText(es.panel.notices.empty)
    await card.getByRole('button', { name: es.panel.notices.retry, exact: true }).click()
    await expectNoticeRows(window)
  })
})

test('hides the notices card when the teacher has no access to the class', async () => {
  await withTeacherPanel('forbidden', async (window, requests) => {
    await expect(window.getByRole('region', { name: es.panel.notices.title })).toBeHidden()
    await expect(window.getByRole('alert')).toBeHidden()
    expect(requests.some((request) => request.path === noticesPath)).toBe(true)
  })
})
