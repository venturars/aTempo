import type { BrowserContext, Page, Route } from '@playwright/test'
import { activeStudentPerson, mockStudentAttendances } from './studentHistoryTestData'
import { createNoticeServer, mockStudentNotices, type NoticeServer } from './studentNoticeTestData'

// Un miércoles con clase, veinte minutos antes de que empiece.
export const classMorning = new Date('2026-11-11T08:40:00+01:00')
const person = activeStudentPerson('ada.lopez@clase.test', 'Ada', 'López')
const student = { email: person.email, profile: 'student', person }
export const openStudentClass = {
  session_id: 'cf2a26b1-f67f-495d-aea3-365c37b639d2',
  date: '2026-11-11',
  starts_at: '09:00',
  course_name: 'Diseño de sistemas'
}

// Simula la sesión de Ada en /api/auth: entra con el login y sale con el logout.
export async function mockStudentSession(
  context: BrowserContext,
  server: NoticeServer = createNoticeServer(),
  { demoStudent = false }: { demoStudent?: boolean } = {}
): Promise<NoticeServer> {
  let signedIn = false
  const session = demoStudent ? { ...student, person: null, demoStudent: true } : student
  await mockStudentAttendances(context)
  await mockStudentNotices(context, server)
  await context.route('**/api/students/me/next-scheduled-session?*', (route) =>
    route.fulfill({ json: { session: null, open_sessions: [openStudentClass] } })
  )
  await context.route(
    /\/api\/auth\/(login|me|check-in-session|refresh|logout)$/,
    async (route: Route) => {
      const { pathname } = new URL(route.request().url())
      if (pathname.endsWith('/login')) {
        signedIn = true
        await route.fulfill({
          status: 200,
          json: session,
          headers: { 'set-cookie': 'atempo_access=test-access; Path=/; HttpOnly; SameSite=Lax' }
        })
        return
      }
      if (pathname.endsWith('/logout')) {
        signedIn = false
        await route.fulfill({ status: 200, json: { success: true } })
        return
      }
      await route.fulfill({
        status: signedIn ? 200 : 401,
        json: signedIn
          ? pathname.endsWith('/check-in-session')
            ? { ...session, person: null }
            : session
          : { code: 'INVALID_TOKEN' }
      })
    }
  )
  return server
}

export async function signIn(page: Page, submit: string): Promise<void> {
  await page.locator('#email').fill('ada.lopez@clase.test')
  await page.locator('#password').fill('auth0-password')
  await page.getByRole('button', { name: submit, exact: true }).click()
}
