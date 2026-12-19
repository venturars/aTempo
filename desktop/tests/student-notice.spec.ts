import { expect, test, type Page } from '@playwright/test'
import { launchHiddenElectron } from './helpers/electron'
import {
  noticeStudentEmail,
  startRouterStub,
  withRouterUrl,
  type RouterReply,
  type RouterRequest
} from './noticeRouterStub'
import { exampleStudent } from '../src/renderer/src/student/studentExample'
import es from '../src/renderer/src/locales/es.json'

test.skip(process.platform !== 'darwin', 'The hidden Electron harness is available on macOS only.')

const noticePath = '/students/me/notices'
const sent = 'Gracias por avisar. Tu profesor ya lo sabe.'
const failed = 'No se pudo enviar el aviso. Puedes volver a intentarlo.'

// Respuesta del router al aviso: 201 con el aviso guardado, como lo devuelve api-router.
function savedNotice(request: RouterRequest): RouterReply {
  return {
    status: 201,
    body: {
      id: request.body.id,
      courseId: 'course-ai-engineering',
      courseName: 'Ingeniería de IA',
      studentId: 'ada',
      studentName: 'Ada López',
      kind: request.body.kind,
      date: request.body.date,
      arrivalTime: request.body.arrivalTime ?? null,
      reason: request.body.reason ?? null,
      createdAt: new Date().toISOString()
    }
  }
}

// Fechas fijas: el formulario toma «hoy» de la fecha del renderer.
const saturday = new Date(2026, 11, 19, 12, 0)
const saturdayDay = '2026-12-19'
// Miércoles a mediodía: día lectivo para las pruebas de la cuenta de demo.
const weekday = new Date(2026, 11, 16, 12, 0)

// Sustituye «ahora» en el renderer, antes de abrir el formulario, para fijar el día del aviso.
async function fixRendererNow(window: Page, now: Date): Promise<void> {
  await window.evaluate((time) => {
    const RealDate = Date
    class FixedDate extends RealDate {
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) super(time)
        else super(...args)
      }
      static now(): number {
        return time
      }
    }
    window.Date = FixedDate as DateConstructor
  }, now.getTime())
}

async function openNoticeForm(window: Page, email: string, now: Date): Promise<void> {
  await window.getByLabel(es.login.form.email, { exact: true }).fill(email)
  await window.getByLabel(es.login.form.password, { exact: true }).fill('auth0-test-password')
  await window.getByRole('button', { name: es.login.form.submit, exact: true }).click()
  await expect(window).toHaveURL(/#\/student\/dashboard$/)
  await fixRendererNow(window, now)
  await window.locator('#avisar-retrasos-ausencias').click()
  await expect(window).toHaveURL(/#\/student\/notice$/)
  await expect(
    window.getByRole('heading', { level: 1, name: es.student.notice.title })
  ).toBeVisible()
}

type NoticeAppOptions = { email?: string; now?: Date }

async function withNoticeApp(
  reply: (request: RouterRequest, attempt: number) => RouterReply,
  run: (window: Page, requests: RouterRequest[]) => Promise<void>,
  options: NoticeAppOptions = {}
): Promise<void> {
  const stub = await startRouterStub(reply)
  try {
    await withRouterUrl(stub.url, async () => {
      const app = await launchHiddenElectron(['--api-transport=http'])
      try {
        const window = await app.firstWindow()
        await openNoticeForm(window, options.email ?? exampleStudent.email, options.now ?? weekday)
        await run(window, stub.requests)
      } finally {
        await app.close()
      }
    })
  } finally {
    await stub.close()
  }
}

test('sends a late arrival notice with its time and reason', async () => {
  await withNoticeApp(
    (request) => (request.path === noticePath ? savedNotice(request) : null),
    async (window, requests) => {
      await window.getByRole('button', { name: es.student.notice.kind.late, exact: true }).click()
      await window.locator('#notice-arrival').fill('10:15')
      await window.locator('#notice-reason').fill('Tren retrasado')
      await window.getByRole('button', { name: es.student.notice.send, exact: true }).click()

      await expect(window.getByRole('status')).toHaveText(sent)
      const [notice] = requests.filter((request) => request.path === noticePath)
      expect(notice).toMatchObject({
        method: 'POST',
        body: { kind: 'late', arrivalTime: '10:15', reason: 'Tren retrasado' }
      })
      expect(notice.body).not.toHaveProperty('expected_email')
    }
  )
})

test('sends an absence notice without time or reason', async () => {
  await withNoticeApp(
    (request) => (request.path === noticePath ? savedNotice(request) : null),
    async (window, requests) => {
      await window
        .getByRole('button', { name: es.student.notice.kind.absence, exact: true })
        .click()
      await window.getByRole('button', { name: es.student.notice.send, exact: true }).click()

      await expect(window.getByRole('status')).toHaveText(sent)
      const [notice] = requests.filter((request) => request.path === noticePath)
      expect(notice.body).toMatchObject({ kind: 'absence' })
      expect(notice.body).not.toHaveProperty('arrivalTime')
      expect(notice.body).not.toHaveProperty('reason')
    }
  )
})

test('keeps the form when sending fails and sends the same notice again', async () => {
  await withNoticeApp(
    (request, attempt) =>
      attempt === 1 ? { status: 503, body: { code: 'SERVICE_UNAVAILABLE' } } : savedNotice(request),
    async (window, requests) => {
      await window.getByRole('button', { name: es.student.notice.kind.late, exact: true }).click()
      await window.locator('#notice-arrival').fill('10:15')
      await window.locator('#notice-reason').fill('Tren retrasado')
      await window.getByRole('button', { name: es.student.notice.send, exact: true }).click()

      await expect(window.getByRole('alert')).toHaveText(failed)
      await expect(window.getByRole('status')).toHaveCount(0)
      await expect(window.locator('#notice-arrival')).toHaveValue('10:15')
      await expect(window.locator('#notice-reason')).toHaveValue('Tren retrasado')

      await window.getByRole('button', { name: es.student.notice.send, exact: true }).click()
      await expect(window.getByRole('status')).toHaveText(sent)
      const notices = requests.filter((request) => request.path === noticePath)
      expect(notices).toHaveLength(2)
      expect(notices[1].body.id).toBe(notices[0].body.id)
    }
  )
})

test('keeps the form when the router does not answer', async () => {
  await withNoticeApp(
    () => null,
    async (window) => {
      await window
        .getByRole('button', { name: es.student.notice.kind.absence, exact: true })
        .click()
      await window.getByRole('button', { name: es.student.notice.send, exact: true }).click()

      await expect(window.getByRole('alert')).toHaveText(failed)
      await expect(window.getByRole('status')).toHaveCount(0)
    }
  )
})

test('sends a late notice from a real account on a Saturday outside the demo hours', async () => {
  await withNoticeApp(
    (request) => (request.path === noticePath ? savedNotice(request) : null),
    async (window, requests) => {
      await window.getByRole('button', { name: es.student.notice.kind.late, exact: true }).click()
      await window.locator('#notice-arrival').fill('19:46')
      await window.getByRole('button', { name: es.student.notice.send, exact: true }).click()

      await expect(window.getByRole('status')).toHaveText(sent)
      const [notice] = requests.filter((request) => request.path === noticePath)
      expect(notice).toMatchObject({
        method: 'POST',
        body: { kind: 'late', date: saturdayDay, arrivalTime: '19:46' }
      })
    },
    { email: noticeStudentEmail, now: saturday }
  )
})

test('blocks the demo account outside 09:00-18:00 and sends nothing', async () => {
  await withNoticeApp(
    (request) => (request.path === noticePath ? savedNotice(request) : null),
    async (window, requests) => {
      await window.getByRole('button', { name: es.student.notice.kind.late, exact: true }).click()
      await window.locator('#notice-arrival').fill('19:46')
      await window.getByRole('button', { name: es.student.notice.send, exact: true }).click()

      await expect(window.getByRole('alert')).toHaveText(es.student.notice.errors.afterEnd)
      expect(requests.filter((request) => request.path === noticePath)).toHaveLength(0)
    }
  )
})

test('blocks the demo account on a Saturday and sends nothing', async () => {
  await withNoticeApp(
    (request) => (request.path === noticePath ? savedNotice(request) : null),
    async (window, requests) => {
      await window.getByRole('button', { name: es.student.notice.kind.late, exact: true }).click()
      await window.locator('#notice-arrival').fill('10:15')
      await window.getByRole('button', { name: es.student.notice.send, exact: true }).click()

      await expect(window.getByRole('alert')).toHaveText(
        es.student.notice.errors.noClassThatDay
      )
      expect(requests.filter((request) => request.path === noticePath)).toHaveLength(0)
    },
    { now: saturday }
  )
})
