import type { BrowserContext, Page, Route } from '@playwright/test'
import { mockStudentAttendances } from './studentHistoryTestData'
import { createNoticeServer, mockStudentNotices, type NoticeServer } from './studentNoticeTestData'

// Un miércoles con clase, veinte minutos antes de que empiece.
export const classMorning = new Date('2026-11-11T08:40:00+01:00')

// Simula la sesión de Ada en /api/auth: entra con el login y sale con el logout.
export async function mockStudentSession(
  context: BrowserContext,
  server: NoticeServer = createNoticeServer()
): Promise<NoticeServer> {
  let signedIn = false
  await mockStudentAttendances(context)
  await mockStudentNotices(context, server)
  await context.route(
    /\/api\/auth\/(login|me|check-in-session|refresh|logout)$/,
    async (route: Route) => {
      const { pathname } = new URL(route.request().url())
      const session = {
        email: 'ada.lopez@clase.test',
        profile: 'student',
        person: null,
        demoStudent: true
      }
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
        json: signedIn ? session : { code: 'INVALID_TOKEN' }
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
